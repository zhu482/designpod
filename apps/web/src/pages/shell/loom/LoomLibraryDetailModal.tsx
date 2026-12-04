import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type { Artifact, Bot } from "@rakazo/contracts";
import { humanizeUiError, InlineFieldError } from "@rakazo/ui-web";
import type {
  LoomPersonalAsset,
  LoomPersonalAssetAnalysisKind,
  LoomPersonalAssetAnalysisState,
} from "@loom/contracts/ipc";
import { skipToken, useQuery } from "@tanstack/react-query";
import {
  BookmarkCheck,
  BookmarkPlus,
  Check,
  Copy,
  Download,
  FileCode2,
  FileText,
  Headphones,
  Loader2,
  MessageSquare,
  PlusSquare,
  Sparkles,
  Star,
  Trash2,
  Wand2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { PdfViewer } from "../../../components/messages/PdfViewer";
import { SandboxedHtmlViewer } from "../../../components/messages/SandboxedHtmlViewer";
import { loomPersonalAssetsApi } from "../../../lib/loom/loom-api-client";
import { decodeArtifactBase64, downloadArtifactBytes } from "../../../lib/pages/artifact-open";
import { useObjectUrl } from "../../../lib/pages/use-object-url";
import { useSpaceQueries } from "../../../lib/query/query";
import {
  AssetEditorialCard,
  AssetIconButton,
  type AssetPreviewStageMode,
  AssetPrimaryButton,
  AssetSecondaryButton,
  AssetTagPills,
  LoomAssetPreviewModal,
} from "./LoomAssetPreviewModal";

export type LibraryModality =
  | "image"
  | "video"
  | "webpage"
  | "presentation"
  | "whiteboard"
  | "doc"
  | "audio"
  | "table"
  | "code";

export interface LibraryItem {
  readonly key: string;
  readonly sourceType: "personal" | "artifact" | "workspace";
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: string;
  readonly extLabel: string;
  readonly modality: LibraryModality;
  readonly subkind?: "clip" | "storyboard" | undefined;
  readonly sizeBytes: number;
  readonly createdAtMs: number;
  readonly botId: string | null;
  readonly spaceId: string | null;
  readonly tags: readonly string[];
  readonly rating: number | null;
  readonly style?: string | undefined;
  readonly usage?: string | undefined;
  readonly previewUrl?: string | undefined;
  readonly textExcerpt?: string | undefined;
  readonly workspacePath?: string | undefined;
  readonly projectId?: string | undefined;
  readonly projectTitle?: string | undefined;
  readonly nodeId?: string | undefined;
  readonly personalAsset?: LoomPersonalAsset | undefined;
  readonly artifact?: (Artifact & { versionCount: number }) | undefined;
}

const MODALITY_LABELS: Record<LibraryModality, string> = {
  image: "图片",
  video: "视频",
  webpage: "网页",
  presentation: "演示文稿",
  whiteboard: "白板",
  doc: "文档",
  audio: "音频",
  table: "表格",
  code: "代码",
};

export function formatLibraryBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatShortDate(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  try {
    const d = new Date(ms);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  } catch {
    return "";
  }
}

export function LoomLibraryDetailModal({
  item,
  botsById,
  starred,
  analysisState,
  onToggleStar,
  onPrev,
  onNext,
  onClose,
  onUseInChat,
  onAddToCanvas,
  onDelete,
  onPersonalAssetUpdated,
  onAnalyzeAsset,
  onSavedArtifact,
}: {
  item: LibraryItem | null;
  botsById: ReadonlyMap<string, Bot>;
  starred: boolean;
  analysisState?: LoomPersonalAssetAnalysisState | undefined;
  onToggleStar: (item: LibraryItem) => void;
  onPrev?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
  onClose: () => void;
  onUseInChat: (item: LibraryItem) => void;
  onAddToCanvas: (item: LibraryItem) => Promise<void>;
  onDelete: (item: LibraryItem) => Promise<void>;
  onPersonalAssetUpdated: (updated: LoomPersonalAsset) => void;
  onAnalyzeAsset?: ((assetId: string, kind?: LoomPersonalAssetAnalysisKind) => Promise<void>) | undefined;
  onSavedArtifact?: (() => void) | undefined;
}) {
  const queries = useSpaceQueries();
  const artifactQuery = useQuery(
    queries.artifacts.getById.queryOptions({
      input: item?.sourceType === "artifact" ? { artifactId: item.id } : skipToken,
    }),
  );

  const [personalText, setPersonalText] = useState<string | null>(null);
  const [naturalDim, setNaturalDim] = useState<{ w: number; h: number } | null>(null);
  const [savingMeta, setSavingMeta] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [addingCanvas, setAddingCanvas] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [triggeringAnalyze, setTriggeringAnalyze] = useState(false);
  const [triggeringPrompt, setTriggeringPrompt] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [savingToLib, setSavingToLib] = useState(false);
  const [savedToLib, setSavedToLib] = useState(false);

  const [nameDraft, setNameDraft] = useState("");
  const [descDraft, setDescDraft] = useState("");
  const [styleDraft, setStyleDraft] = useState("");
  const [usageDraft, setUsageDraft] = useState("");
  const [tagsDraft, setTagsDraft] = useState("");
  const [ratingDraft, setRatingDraft] = useState<number>(0);

  useEffect(() => {
    if (!item) return;
    setSavedFlag(false);
    setSavedToLib(false);
    setCopiedPrompt(false);
    setNaturalDim(null);
    setNameDraft(item.name);
    setDescDraft(item.description);
    setStyleDraft(item.style ?? "");
    setUsageDraft(item.usage ?? "");
    setTagsDraft(item.tags.join(", "));
    setRatingDraft(item.rating ?? 0);
    setPersonalText(item.textExcerpt ?? null);

    if (
      (item.sourceType === "personal" || item.sourceType === "workspace") &&
      item.previewUrl &&
      (item.modality === "code" ||
        item.modality === "doc" ||
        item.modality === "table" ||
        item.modality === "webpage" ||
        item.modality === "presentation" ||
        item.modality === "whiteboard" ||
        item.subkind === "clip" ||
        item.subkind === "storyboard") &&
      item.mimeType !== "application/pdf"
    ) {
      let cancelled = false;
      fetch(item.previewUrl, { credentials: "include" })
        .then((res) => (res.ok ? res.text() : ""))
        .then((text) => {
          if (!cancelled && text) setPersonalText(text.slice(0, 120_000));
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }
    return undefined;
  }, [item]);

  const artifactBytes = useMemo(
    () => (artifactQuery.data ? decodeArtifactBase64(artifactQuery.data.contentBase64) : null),
    [artifactQuery.data],
  );
  const emptyBytes = useMemo(() => new Uint8Array(0), []);
  const artifactObjectUrl = useObjectUrl(
    artifactBytes && item?.sourceType === "artifact" ? artifactBytes : emptyBytes,
    item?.mimeType ?? "application/octet-stream",
  );
  const artifactText = useMemo(() => {
    if (!artifactBytes) return null;
    if (
      item?.modality === "code" ||
      item?.modality === "doc" ||
      item?.modality === "table" ||
      item?.mimeType === "text/html"
    ) {
      return new TextDecoder().decode(artifactBytes).slice(0, 60_000);
    }
    return null;
  }, [artifactBytes, item?.mimeType, item?.modality]);

  if (!item) return null;

  const bot = item.botId ? botsById.get(item.botId) : undefined;
  const mediaSrc =
    item.sourceType === "personal" || item.sourceType === "workspace"
      ? item.previewUrl
      : artifactBytes
        ? artifactObjectUrl
        : undefined;
  const textBody =
    item.sourceType === "personal" || item.sourceType === "workspace"
      ? personalText
      : artifactText;

  const handleDownload = async () => {
    if (item.sourceType === "artifact") {
      if (artifactBytes) {
        downloadArtifactBytes(item.name, item.mimeType, artifactBytes);
      }
      return;
    }
    if (item.previewUrl) {
      const a = document.createElement("a");
      a.href = item.previewUrl;
      a.download = item.name;
      a.click();
    }
  };

  const handleSaveMeta = async () => {
    if (item.sourceType !== "personal") return;
    setSavingMeta(true);
    try {
      const nextTags = tagsDraft
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const updated = await loomPersonalAssetsApi.patch(item.id, {
        name: nameDraft.trim() || item.name,
        description: descDraft.trim(),
        style: styleDraft.trim(),
        usage: usageDraft.trim(),
        tags: nextTags,
        ...(ratingDraft > 0 ? { rating: ratingDraft } : {}),
      });
      onPersonalAssetUpdated(updated);
      setSavedFlag(true);
      window.setTimeout(() => setSavedFlag(false), 1800);
    } finally {
      setSavingMeta(false);
    }
  };

  const isLoadingArtifact = item.sourceType === "artifact" && artifactQuery.isLoading;
  const isImageReady = !isLoadingArtifact && item.modality === "image" && Boolean(mediaSrc);
  const isHtmlPreview =
    (item.modality === "webpage" ||
      item.modality === "presentation" ||
      item.mimeType === "text/html") &&
    Boolean(textBody);
  const isRichDoc =
    !isLoadingArtifact &&
    ((item.mimeType === "application/pdf" && (Boolean(artifactBytes) || Boolean(mediaSrc))) ||
      isHtmlPreview ||
      (Boolean(textBody) &&
        item.modality !== "whiteboard" &&
        item.subkind !== "clip" &&
        item.subkind !== "storyboard"));

  const stageMode: AssetPreviewStageMode = isImageReady
    ? "image"
    : isRichDoc
      ? "fullbleed"
      : "framed";

  const sourceTitle =
    item.sourceType === "personal"
      ? "个人素材库"
      : item.sourceType === "workspace"
        ? bot
          ? `${bot.name} · ${item.projectTitle || "画布创作"}`
          : item.projectTitle || "画布创作"
        : bot
          ? `智能体 · ${bot.name}`
          : "会话产物";

  const stageBadgeLeft = `${sourceTitle} · ${item.extLabel}`;
  const stageBadgeRight =
    naturalDim && item.modality === "image"
      ? `${naturalDim.w} × ${naturalDim.h}`
      : formatLibraryBytes(item.sizeBytes);

  const categoryBadge = [
    MODALITY_LABELS[item.modality],
    item.style || item.usage || "",
  ]
    .filter(Boolean)
    .join(" · ");

  const subtitleSpecs = [
    item.extLabel,
    formatLibraryBytes(item.sizeBytes),
    formatShortDate(item.createdAtMs),
  ].filter(Boolean);

  const renderStageBody = (inFullscreen: boolean) => {
    if (isLoadingArtifact) {
      return (
        <div className="flex items-center gap-2 text-body-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          <span>正在加载预览…</span>
        </div>
      );
    }
    if (item.modality === "image" && mediaSrc) {
      return (
        <img
          src={mediaSrc}
          alt={item.name}
          draggable={false}
          onLoad={(e) => {
            const el = e.currentTarget;
            if (el.naturalWidth > 0 && el.naturalHeight > 0) {
              setNaturalDim({ w: el.naturalWidth, h: el.naturalHeight });
            }
          }}
          className={
            inFullscreen
              ? "block max-h-[88vh] max-w-[90vw] rounded-xl object-contain shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
              : "block max-h-[min(520px,64vh)] w-auto max-w-full object-contain"
          }
        />
      );
    }
    if (item.modality === "video" && !item.subkind && mediaSrc) {
      return (
        <video
          src={mediaSrc}
          controls
          className={
            inFullscreen
              ? "max-h-[86vh] max-w-[90vw] rounded-2xl bg-black shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
              : "max-h-[min(520px,64vh)] max-w-full rounded-2xl bg-black shadow-[0_18px_48px_rgba(20,21,24,0.16)] ring-1 ring-border/40"
          }
        />
      );
    }
    if (item.modality === "whiteboard" || item.subkind === "clip" || item.subkind === "storyboard") {
      const badgeLabel =
        item.modality === "whiteboard"
          ? "思考白板"
          : item.subkind === "clip"
            ? "视频剪辑工程"
            : "分镜脚本";
      let summaryHint = "点击右侧「加入画布」即可在专业编辑器中继续创作";
      if (textBody) {
        try {
          const parsed = JSON.parse(textBody) as Record<string, unknown>;
          const nodesCount = Array.isArray(parsed.nodes)
            ? parsed.nodes.length
            : Array.isArray(parsed.elements)
              ? parsed.elements.length
              : null;
          const tracksCount = Array.isArray(parsed.tracks)
            ? parsed.tracks.length
            : Array.isArray(parsed.scenes)
              ? parsed.scenes.length
              : null;
          if (nodesCount !== null) {
            summaryHint = `包含 ${nodesCount} 个白板元素 · 可直接加入画布继续编辑`;
          } else if (tracksCount !== null) {
            summaryHint = `包含 ${tracksCount} 条轨道 / 镜头 · 可直接加入画布继续剪辑`;
          }
        } catch {
          // Keep default summary hint
        }
      }
      return (
        <div className="flex w-full max-w-md flex-col items-center gap-3.5 rounded-2xl border border-border/50 bg-card/95 px-8 py-9 text-center shadow-[0_16px_44px_rgba(20,21,24,0.08)] backdrop-blur-md">
          <span className="inline-flex items-center rounded-full bg-[#C7BEDB]/30 px-3 py-1 text-[12px] font-medium text-foreground">
            {badgeLabel}
          </span>
          <p className="max-w-xs break-words text-[15px] font-semibold text-foreground">
            {item.name}
          </p>
          <p className="text-[12.5px] leading-relaxed text-muted-foreground">{summaryHint}</p>
        </div>
      );
    }
    if (item.modality === "audio" && mediaSrc) {
      return (
        <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-border/50 bg-card/95 p-7 shadow-[0_16px_44px_rgba(20,21,24,0.10)] backdrop-blur-md">
          <div className="flex size-14 items-center justify-center rounded-2xl bg-[#F4F2F7] text-foreground dark:bg-muted">
            <Headphones className="size-6" strokeWidth={1.7} />
          </div>
          <div className="text-center">
            <p className="text-[14px] font-semibold text-foreground">{item.name}</p>
            <p className="mt-0.5 font-mono text-[12px] text-muted-foreground">
              {item.extLabel} · {formatLibraryBytes(item.sizeBytes)}
            </p>
          </div>
          <audio src={mediaSrc} controls className="w-full" />
        </div>
      );
    }
    if (item.mimeType === "application/pdf" && item.sourceType === "artifact" && artifactBytes) {
      return (
        <div className="h-full w-full">
          <PdfViewer bytes={artifactBytes} title={item.name} />
        </div>
      );
    }
    if (item.mimeType === "application/pdf" && mediaSrc) {
      return <iframe src={mediaSrc} title={item.name} className="h-full w-full border-0" />;
    }
    if (isHtmlPreview && textBody) {
      return (
        <div className="h-full w-full">
          <SandboxedHtmlViewer html={textBody} title={item.name} />
        </div>
      );
    }
    if ((item.mimeType.includes("markdown") || item.name.endsWith(".md")) && textBody) {
      return (
        <div className="rk-scroll h-full w-full overflow-auto bg-card p-6">
          <ChatMarkdown>{textBody}</ChatMarkdown>
        </div>
      );
    }
    if (textBody) {
      return (
        <pre className="rk-scroll h-full w-full overflow-auto bg-card p-5 font-mono text-[12px] leading-relaxed text-foreground">
          {textBody}
        </pre>
      );
    }
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-border/50 bg-card/90 px-8 py-10 text-center text-muted-foreground shadow-[0_12px_32px_rgba(20,21,24,0.06)]">
        {item.modality === "code" ? (
          <FileCode2 className="size-10 opacity-55" />
        ) : (
          <FileText className="size-10 opacity-55" />
        )}
        <span className="max-w-xs break-all text-body-sm font-medium text-foreground">
          {item.name}
        </span>
        <span className="text-[12px]">点击右上角下载按钮获取原文件</span>
      </div>
    );
  };

  return (
    <LoomAssetPreviewModal
      open
      itemKey={item.key}
      title={item.name}
      subtitleSpecs={subtitleSpecs}
      categoryBadge={categoryBadge}
      stageBadgeLeft={stageBadgeLeft}
      stageBadgeRight={stageBadgeRight}
      stageMode={stageMode}
      allowZoom={isImageReady}
      allowFullscreen={item.modality !== "audio"}
      onPrev={onPrev}
      onNext={onNext}
      prevLabel="上一个资料 (←)"
      nextLabel="下一个资料 (→)"
      onClose={onClose}
      stageContent={renderStageBody(false)}
      fullscreenContent={renderStageBody(true)}
      topRightActions={
        <>
          <AssetIconButton
            label={starred ? "取消星标" : "星标收藏"}
            onClick={() => onToggleStar(item)}
          >
            <Star
              className={`size-[17px] ${starred ? "fill-[#F0B699] text-[#C47000]" : ""}`}
              strokeWidth={1.8}
            />
          </AssetIconButton>
          <AssetIconButton label="下载原文件" onClick={() => void handleDownload()}>
            <Download className="size-[17px]" strokeWidth={1.8} />
          </AssetIconButton>
          <AssetIconButton
            danger
            label="删除"
            disabled={deleting}
            onClick={async () => {
              setDeleting(true);
              try {
                await onDelete(item);
              } finally {
                setDeleting(false);
              }
            }}
          >
            {deleting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Trash2 className="size-[17px]" strokeWidth={1.8} />
            )}
          </AssetIconButton>
        </>
      }
      primaryAction={
        <AssetPrimaryButton onClick={() => onUseInChat(item)}>
          <MessageSquare className="size-4" strokeWidth={1.8} />
          <span>发到对话使用</span>
        </AssetPrimaryButton>
      }
      secondaryActions={
        <>
          <AssetSecondaryButton
            disabled={addingCanvas}
            onClick={async () => {
              setAddingCanvas(true);
              try {
                await onAddToCanvas(item);
              } finally {
                setAddingCanvas(false);
              }
            }}
          >
            {addingCanvas ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <PlusSquare className="size-3.5" strokeWidth={1.8} />
            )}
            <span>加入画布</span>
          </AssetSecondaryButton>

          {item.sourceType === "artifact" && artifactBytes ? (
            <AssetSecondaryButton
              active={savedToLib}
              disabled={savingToLib}
              onClick={async () => {
                setSavingToLib(true);
                try {
                  await loomPersonalAssetsApi.createFromBytes({
                    name: item.name,
                    mime: item.mimeType,
                    bytes: artifactBytes,
                    ...(item.description ? { description: item.description } : {}),
                  });
                  setSavedToLib(true);
                  onSavedArtifact?.();
                  window.setTimeout(() => setSavedToLib(false), 2400);
                } finally {
                  setSavingToLib(false);
                }
              }}
            >
              {savingToLib ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : savedToLib ? (
                <BookmarkCheck className="size-3.5 text-[#2E9E5B]" strokeWidth={1.8} />
              ) : (
                <BookmarkPlus className="size-3.5" strokeWidth={1.8} />
              )}
              <span>{savedToLib ? "已存入资料库" : "存入资料库"}</span>
            </AssetSecondaryButton>
          ) : (
            <AssetSecondaryButton onClick={() => void handleDownload()}>
              <Download className="size-3.5" strokeWidth={1.8} />
              <span>下载原文件</span>
            </AssetSecondaryButton>
          )}
        </>
      }
      footerLeft={sourceTitle}
      footerRight={
        <span className="font-mono text-[12px] text-muted-foreground">{item.mimeType}</span>
      }
    >
      {item.sourceType === "personal" ? (
        <>
          {/* AI Reverse Prompt Editorial Card */}
          <AssetEditorialCard
            title="AI 复刻提示词"
            action={
              <div className="flex items-center gap-1.5">
                {item.personalAsset?.prompt?.text ? (
                  <button
                    type="button"
                    onClick={() => {
                      const text = item.personalAsset?.prompt?.text;
                      if (!text) return;
                      void navigator.clipboard.writeText(text).then(() => {
                        setCopiedPrompt(true);
                        window.setTimeout(() => setCopiedPrompt(false), 1800);
                      });
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-card px-2.5 py-1 text-[12px] font-medium text-foreground shadow-[0_1px_4px_rgba(20,21,24,0.06)] transition-colors hover:bg-muted"
                  >
                    {copiedPrompt ? (
                      <Check className="size-3 text-[#2E9E5B]" strokeWidth={2} />
                    ) : (
                      <Copy className="size-3" strokeWidth={1.8} />
                    )}
                    <span>{copiedPrompt ? "已复制" : "复制"}</span>
                  </button>
                ) : null}
                {onAnalyzeAsset ? (
                  <button
                    type="button"
                    disabled={
                      triggeringPrompt ||
                      analysisState?.promptStatus === "queued" ||
                      analysisState?.promptStatus === "running"
                    }
                    onClick={async () => {
                      setTriggeringPrompt(true);
                      try {
                        await onAnalyzeAsset(item.id, "prompt");
                      } finally {
                        setTriggeringPrompt(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-[#F4F2F7] px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-[#C7BEDB]/40 disabled:opacity-60 dark:bg-card"
                  >
                    {triggeringPrompt ||
                    analysisState?.promptStatus === "queued" ||
                    analysisState?.promptStatus === "running" ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <Wand2 className="size-3" strokeWidth={1.8} />
                    )}
                    <span>
                      {analysisState?.promptStatus === "queued" ||
                      analysisState?.promptStatus === "running"
                        ? "反推中…"
                        : "AI 反推"}
                    </span>
                  </button>
                ) : null}
              </div>
            }
          >
            {analysisState?.promptStatus === "failed" && analysisState.promptError ? (
              <InlineFieldError
                message={`反推失败：${humanizeUiError(analysisState.promptError)}`}
              />
            ) : null}
            {item.personalAsset?.prompt?.text ? (
              <p className="max-h-36 overflow-y-auto whitespace-pre-wrap text-[13px] leading-relaxed text-muted-foreground text-pretty">
                {item.personalAsset.prompt.text}
              </p>
            ) : (
              <p className="text-[12px] leading-relaxed text-muted-foreground">
                点击「AI 反推」，自动提炼可直接用于复刻生图或文档生成的结构化提示词。
              </p>
            )}
          </AssetEditorialCard>

          {/* Personal Metadata Editor Card */}
          <AssetEditorialCard
            title="素材档案编辑"
            action={
              <div className="flex items-center gap-1.5">
                {onAnalyzeAsset ? (
                  <button
                    type="button"
                    disabled={
                      triggeringAnalyze ||
                      analysisState?.metadataStatus === "queued" ||
                      analysisState?.metadataStatus === "running"
                    }
                    onClick={async () => {
                      setTriggeringAnalyze(true);
                      try {
                        await onAnalyzeAsset(item.id);
                      } finally {
                        setTriggeringAnalyze(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-[#F4F2F7] px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-[#C7BEDB]/40 disabled:opacity-60 dark:bg-card"
                  >
                    {triggeringAnalyze ||
                    analysisState?.metadataStatus === "queued" ||
                    analysisState?.metadataStatus === "running" ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <Sparkles className="size-3" strokeWidth={1.8} />
                    )}
                    <span>
                      {analysisState?.metadataStatus === "queued" ||
                      analysisState?.metadataStatus === "running"
                        ? "总结中…"
                        : "AI 总结"}
                    </span>
                  </button>
                ) : null}
                <div className="flex items-center gap-0.5">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      aria-label={`${star} 星`}
                      onClick={() => setRatingDraft(ratingDraft === star ? 0 : star)}
                      className="p-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <Star
                        className={`size-3.5 ${
                          star <= ratingDraft ? "fill-[#F0B699] text-[#C47000]" : ""
                        }`}
                      />
                    </button>
                  ))}
                </div>
              </div>
            }
          >
            {analysisState?.metadataStatus === "failed" && analysisState.metadataError ? (
              <InlineFieldError
                message={`AI 总结失败：${humanizeUiError(analysisState.metadataError)}`}
              />
            ) : null}

            <div className="flex flex-col gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-muted-foreground">名称</span>
                <input
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-muted-foreground">说明 / 摘要</span>
                <textarea
                  rows={2}
                  value={descDraft}
                  onChange={(e) => setDescDraft(e.target.value)}
                  placeholder="AI 自动总结或手写备注…"
                  className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-muted-foreground">风格</span>
                  <input
                    type="text"
                    value={styleDraft}
                    onChange={(e) => setStyleDraft(e.target.value)}
                    placeholder="如：雾感极简"
                    className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-muted-foreground">用途</span>
                  <input
                    type="text"
                    value={usageDraft}
                    onChange={(e) => setUsageDraft(e.target.value)}
                    placeholder="如：海报主视觉"
                    className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-medium text-muted-foreground">
                  标签（逗号分隔）
                </span>
                <input
                  type="text"
                  value={tagsDraft}
                  onChange={(e) => setTagsDraft(e.target.value)}
                  placeholder="品牌, 材质, 参考"
                  className="rounded-xl border border-border/60 bg-card px-3 py-1.5 text-[13px] text-foreground outline-none transition-colors focus:border-foreground/30"
                />
              </label>

              <button
                type="button"
                disabled={savingMeta}
                onClick={() => void handleSaveMeta()}
                className="mt-0.5 inline-flex h-8 items-center justify-center gap-1.5 rounded-full bg-card px-3 text-[12px] font-medium text-foreground shadow-[0_1px_4px_rgba(20,21,24,0.06)] ring-1 ring-border/50 transition-colors hover:bg-muted disabled:opacity-50"
              >
                {savingMeta ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : savedFlag ? (
                  <Check className="size-3.5 text-[#2E9E5B]" />
                ) : null}
                <span>{savedFlag ? "已保存修改" : "保存档案修改"}</span>
              </button>
            </div>
          </AssetEditorialCard>

          <AssetTagPills tags={item.tags} limit={12} />
        </>
      ) : (
        <>
          {item.description ? (
            <AssetEditorialCard title="产物说明">
              <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-muted-foreground text-pretty">
                {item.description}
              </p>
            </AssetEditorialCard>
          ) : null}

          <AssetEditorialCard title="产物信息">
            <dl className="grid grid-cols-2 gap-y-2 text-[12px]">
              <dt className="text-muted-foreground">所属智能体</dt>
              <dd className="text-end font-medium text-foreground">{bot?.name ?? "当前空间"}</dd>
              <dt className="text-muted-foreground">文件格式</dt>
              <dd className="text-end font-mono text-foreground">{item.extLabel}</dd>
              <dt className="text-muted-foreground">文件大小</dt>
              <dd className="text-end font-mono tabular-nums text-foreground">
                {formatLibraryBytes(item.sizeBytes)}
              </dd>
              {item.artifact?.versionCount ? (
                <>
                  <dt className="text-muted-foreground">版本数</dt>
                  <dd className="text-end font-mono tabular-nums text-foreground">
                    v{item.artifact.versionCount}
                  </dd>
                </>
              ) : null}
            </dl>
          </AssetEditorialCard>

          <AssetTagPills tags={item.tags} limit={12} />
        </>
      )}
    </LoomAssetPreviewModal>
  );
}
