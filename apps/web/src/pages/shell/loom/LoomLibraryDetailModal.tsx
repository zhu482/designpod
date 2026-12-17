import type {
  LoomPersonalAsset,
  LoomPersonalAssetAnalysisKind,
  LoomPersonalAssetAnalysisState,
} from "@designpod/canvas-contracts/ipc";
import {
  isLoomAgentFileUrl,
  isLoomFileUrl,
  scopeLoomHttpUrl,
} from "@designpod/canvas-host/loom-file-url";
import { ChatMarkdown } from "@designpod/chat-ui/web";
import type { Artifact, Bot } from "@designpod/contracts";
import { humanizeUiError, InlineFieldError } from "@designpod/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { skipToken, useQuery } from "@tanstack/react-query";
import {
  Bookmark as BookmarkCheck,
  Bookmark as BookmarkPlus,
  Check,
  Copy,
  Download,
  FileCode2,
  FileText,
  Headphones,
  LoaderCircle,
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
import type { AssetPreviewStageMode } from "./LoomAssetPreviewModal";
import {
  AssetEditorialCard,
  AssetIconButton,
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

const MODALITY_LABELS: Record<LibraryModality, MessageDescriptor> = {
  image: msg`Image`,
  video: msg`Video`,
  webpage: msg`Webpage`,
  presentation: msg`Presentation`,
  whiteboard: msg`Whiteboard`,
  doc: msg`Document`,
  audio: msg`Audio`,
  table: msg`Spreadsheet`,
  code: msg`Code`,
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
  onAnalyzeAsset?:
    | ((assetId: string, kind?: LoomPersonalAssetAnalysisKind) => Promise<void>)
    | undefined;
  onSavedArtifact?: (() => void) | undefined;
}) {
  const { t, i18n } = useLingui();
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

    const scopedPreviewUrl = item.previewUrl ? scopeLoomHttpUrl(item.previewUrl) : undefined;
    const isHtmlSource =
      item.modality === "webpage" ||
      item.modality === "presentation" ||
      item.mimeType === "text/html";
    const usesDirectWorkspaceHtmlFrame =
      isHtmlSource && item.sourceType === "workspace" && isLoomAgentFileUrl(scopedPreviewUrl);

    if (
      !usesDirectWorkspaceHtmlFrame &&
      (item.sourceType === "personal" || item.sourceType === "workspace") &&
      scopedPreviewUrl &&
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
      const fetchUrl =
        isHtmlSource && isLoomFileUrl(scopedPreviewUrl)
          ? `${scopedPreviewUrl}${scopedPreviewUrl.includes("?") ? "&" : "?"}standalone=1`
          : scopedPreviewUrl;
      fetch(fetchUrl, { credentials: "include" })
        .then((res) => (res.ok ? res.text() : ""))
        .then((text) => {
          if (!cancelled && text) {
            setPersonalText(isHtmlSource ? text : text.slice(0, 120_000));
          }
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
    if (item?.mimeType === "text/html") {
      return new TextDecoder().decode(artifactBytes);
    }
    if (item?.modality === "code" || item?.modality === "doc" || item?.modality === "table") {
      return new TextDecoder().decode(artifactBytes).slice(0, 60_000);
    }
    return null;
  }, [artifactBytes, item?.mimeType, item?.modality]);

  if (!item) return null;

  const bot = item.botId ? botsById.get(item.botId) : undefined;
  const scopedPreviewUrl = item.previewUrl ? scopeLoomHttpUrl(item.previewUrl) : undefined;
  const mediaSrc =
    item.sourceType === "personal" || item.sourceType === "workspace"
      ? scopedPreviewUrl
      : artifactBytes
        ? artifactObjectUrl
        : undefined;
  const textBody =
    item.sourceType === "personal" || item.sourceType === "workspace" ? personalText : artifactText;

  const handleDownload = async () => {
    if (item.sourceType === "artifact") {
      if (artifactBytes) {
        downloadArtifactBytes(item.name, item.mimeType, artifactBytes);
      }
      return;
    }
    if (scopedPreviewUrl) {
      const isHtmlItem =
        item.modality === "webpage" ||
        item.modality === "presentation" ||
        item.mimeType === "text/html";
      const downloadHref =
        isHtmlItem && isLoomFileUrl(scopedPreviewUrl)
          ? `${scopedPreviewUrl}${scopedPreviewUrl.includes("?") ? "&" : "?"}standalone=1&download=1`
          : scopedPreviewUrl;
      const a = document.createElement("a");
      a.href = downloadHref;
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
  const isHtmlItem =
    item.modality === "webpage" ||
    item.modality === "presentation" ||
    item.mimeType === "text/html";
  const isWorkspaceHtmlFrame =
    isHtmlItem && item.sourceType === "workspace" && isLoomAgentFileUrl(mediaSrc);
  const isHtmlPreview = isHtmlItem && (isWorkspaceHtmlFrame || Boolean(textBody));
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
      ? t`Personal Library`
      : item.sourceType === "workspace"
        ? bot
          ? `${bot.name} · ${item.projectTitle || t`Canvas Creation`}`
          : item.projectTitle || t`Canvas Creation`
        : bot
          ? t`Assistant · ${bot.name}`
          : t`Session Output`;

  const stageBadgeLeft = `${sourceTitle} · ${item.extLabel}`;
  const stageBadgeRight =
    naturalDim && item.modality === "image"
      ? `${naturalDim.w} × ${naturalDim.h}`
      : formatLibraryBytes(item.sizeBytes);

  const categoryBadge = [i18n._(MODALITY_LABELS[item.modality]), item.style || item.usage || ""]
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
          <LoaderCircle className="size-4 animate-spin" />
          <span>{t`Loading preview…`}</span>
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
    if (
      item.modality === "whiteboard" ||
      item.subkind === "clip" ||
      item.subkind === "storyboard"
    ) {
      const badgeLabel =
        item.modality === "whiteboard"
          ? t`Whiteboard`
          : item.subkind === "clip"
            ? t`Video Edit Project`
            : t`Storyboard`;
      let summaryHint = t`Click "Add to canvas" on the right to continue editing`;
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
            summaryHint = t`Contains ${nodesCount} whiteboard elements · Add to canvas to continue editing`;
          } else if (tracksCount !== null) {
            summaryHint = t`Contains ${tracksCount} tracks / scenes · Add to canvas to continue editing`;
          }
        } catch {
          // Keep default summary hint
        }
      }
      return (
        <div className="flex w-full max-w-md flex-col items-center gap-3.5 rounded-2xl border border-border/50 bg-card/95 px-8 py-9 text-center shadow-[0_16px_44px_rgba(20,21,24,0.08)] backdrop-blur-md">
          <span className="inline-flex items-center rounded-full bg-[#C7BEDB]/30 px-3 py-1 text-label font-medium text-foreground">
            {badgeLabel}
          </span>
          <p className="max-w-xs break-words text-body-lg font-semibold text-foreground">
            {item.name}
          </p>
          <p className="text-body-sm leading-relaxed text-muted-foreground">{summaryHint}</p>
        </div>
      );
    }
    if (item.modality === "audio" && mediaSrc) {
      return (
        <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-border/50 bg-card/95 p-7 shadow-[0_16px_44px_rgba(20,21,24,0.10)] backdrop-blur-md">
          <div className="flex size-14 items-center justify-center rounded-2xl bg-muted text-foreground">
            <Headphones className="size-6" />
          </div>
          <div className="text-center">
            <p className="text-body font-semibold text-foreground">{item.name}</p>
            <p className="mt-0.5 font-mono text-label text-muted-foreground">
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
    if (isWorkspaceHtmlFrame && mediaSrc) {
      return (
        <div className="h-full w-full">
          <iframe
            src={mediaSrc}
            title={item.name}
            sandbox="allow-scripts allow-same-origin"
            className="h-full w-full border-0 bg-background"
          />
        </div>
      );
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
        <pre className="rk-scroll h-full w-full overflow-auto bg-card p-5 font-mono text-label leading-relaxed text-foreground">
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
        <span className="text-label">{t`Click Download above to get the original file`}</span>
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
      prevLabel={t`Previous item (←)`}
      nextLabel={t`Next item (→)`}
      onClose={onClose}
      stageContent={renderStageBody(false)}
      fullscreenContent={renderStageBody(true)}
      topRightActions={
        <>
          <AssetIconButton label={starred ? t`Unstar` : t`Star`} onClick={() => onToggleStar(item)}>
            <Star className={`size-4 ${starred ? "fill-[#F0B699] text-warning" : ""}`} />
          </AssetIconButton>
          <AssetIconButton label={t`Download original`} onClick={() => void handleDownload()}>
            <Download className="size-4" />
          </AssetIconButton>
          <AssetIconButton
            danger
            label={t`Delete`}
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
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <Trash2 className="size-4" />
            )}
          </AssetIconButton>
        </>
      }
      primaryAction={
        <AssetPrimaryButton onClick={() => onUseInChat(item)}>
          <MessageSquare className="size-4" />
          <span>{t`Use in chat`}</span>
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
              <LoaderCircle className="size-3.5 animate-spin" />
            ) : (
              <PlusSquare className="size-3.5" />
            )}
            <span>{t`Add to canvas`}</span>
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
                <LoaderCircle className="size-3.5 animate-spin" />
              ) : savedToLib ? (
                <BookmarkCheck className="size-3.5 text-success" />
              ) : (
                <BookmarkPlus className="size-3.5" />
              )}
              <span>{savedToLib ? t`Saved to library` : t`Save to library`}</span>
            </AssetSecondaryButton>
          ) : (
            <AssetSecondaryButton onClick={() => void handleDownload()}>
              <Download className="size-3.5" />
              <span>{t`Download original`}</span>
            </AssetSecondaryButton>
          )}
        </>
      }
      footerLeft={sourceTitle}
      footerRight={
        <span className="font-mono text-label text-muted-foreground">{item.mimeType}</span>
      }
    >
      {item.sourceType === "personal" ? (
        <>
          {/* AI Reverse Prompt Editorial Card */}
          <AssetEditorialCard
            title={t`AI Reverse Prompt`}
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
                    className="inline-flex items-center gap-1 rounded-full bg-card px-2.5 py-1 text-label font-medium text-foreground shadow-[0_1px_4px_rgba(20,21,24,0.06)] transition-colors hover:bg-muted"
                  >
                    {copiedPrompt ? (
                      <Check className="size-3 text-success" />
                    ) : (
                      <Copy className="size-3" />
                    )}
                    <span>{copiedPrompt ? t`Copied` : t`Copy`}</span>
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
                    className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-caption font-medium text-foreground transition-colors hover:bg-[#C7BEDB]/40 disabled:opacity-60 dark:bg-card"
                  >
                    {triggeringPrompt ||
                    analysisState?.promptStatus === "queued" ||
                    analysisState?.promptStatus === "running" ? (
                      <LoaderCircle className="size-3 animate-spin" />
                    ) : (
                      <Wand2 className="size-3" />
                    )}
                    <span>
                      {analysisState?.promptStatus === "queued" ||
                      analysisState?.promptStatus === "running"
                        ? t`Extracting…`
                        : t`AI Extract`}
                    </span>
                  </button>
                ) : null}
              </div>
            }
          >
            {analysisState?.promptStatus === "failed" && analysisState.promptError ? (
              <InlineFieldError
                message={t`Prompt extraction failed: ${humanizeUiError(analysisState.promptError)}`}
              />
            ) : null}
            {item.personalAsset?.prompt?.text ? (
              <p className="max-h-36 overflow-y-auto whitespace-pre-wrap text-body-sm leading-relaxed text-muted-foreground text-pretty">
                {item.personalAsset.prompt.text}
              </p>
            ) : (
              <p className="text-label leading-relaxed text-muted-foreground">
                {t`Click "AI Extract" to generate structured prompts ready for image remixing or document generation.`}
              </p>
            )}
          </AssetEditorialCard>

          {/* Personal Metadata Editor Card */}
          <AssetEditorialCard
            title={t`Asset Details`}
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
                    className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-caption font-medium text-foreground transition-colors hover:bg-[#C7BEDB]/40 disabled:opacity-60 dark:bg-card"
                  >
                    {triggeringAnalyze ||
                    analysisState?.metadataStatus === "queued" ||
                    analysisState?.metadataStatus === "running" ? (
                      <LoaderCircle className="size-3 animate-spin" />
                    ) : (
                      <Sparkles className="size-3" />
                    )}
                    <span>
                      {analysisState?.metadataStatus === "queued" ||
                      analysisState?.metadataStatus === "running"
                        ? t`Summarizing…`
                        : t`AI Summary`}
                    </span>
                  </button>
                ) : null}
                <div className="flex items-center gap-0.5">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      aria-label={t`${star} stars`}
                      onClick={() => setRatingDraft(ratingDraft === star ? 0 : star)}
                      className="p-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <Star
                        className={`size-3.5 ${
                          star <= ratingDraft ? "fill-[#F0B699] text-warning" : ""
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
                message={t`AI summary failed: ${humanizeUiError(analysisState.metadataError)}`}
              />
            ) : null}

            <div className="flex flex-col gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-caption font-medium text-muted-foreground">{t`Name`}</span>
                <input
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-caption font-medium text-muted-foreground">{t`Description / Summary`}</span>
                <textarea
                  rows={2}
                  value={descDraft}
                  onChange={(e) => setDescDraft(e.target.value)}
                  placeholder={t`AI-generated summary or manual notes…`}
                  className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-caption font-medium text-muted-foreground">{t`Style`}</span>
                  <input
                    type="text"
                    value={styleDraft}
                    onChange={(e) => setStyleDraft(e.target.value)}
                    placeholder={t`e.g. Ethereal Minimal`}
                    className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-caption font-medium text-muted-foreground">{t`Use case`}</span>
                  <input
                    type="text"
                    value={usageDraft}
                    onChange={(e) => setUsageDraft(e.target.value)}
                    placeholder={t`e.g. Hero Poster`}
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
                  value={tagsDraft}
                  onChange={(e) => setTagsDraft(e.target.value)}
                  placeholder={t`Brand, texture, reference`}
                  className="rounded-lg border border-input bg-transparent dark:bg-input/30 px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30"
                />
              </label>

              <button
                type="button"
                disabled={savingMeta}
                onClick={() => void handleSaveMeta()}
                className="mt-0.5 inline-flex h-8 items-center justify-center gap-1.5 rounded-full bg-card px-3 text-label font-medium text-foreground shadow-[0_1px_4px_rgba(20,21,24,0.06)] ring-1 ring-border/50 transition-colors hover:bg-muted disabled:opacity-50"
              >
                {savingMeta ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : savedFlag ? (
                  <Check className="size-3.5 text-success" />
                ) : null}
                <span>{savedFlag ? t`Changes saved` : t`Save changes`}</span>
              </button>
            </div>
          </AssetEditorialCard>

          <AssetTagPills tags={item.tags} limit={12} />
        </>
      ) : (
        <>
          {item.description ? (
            <AssetEditorialCard title={t`Output Description`}>
              <p className="whitespace-pre-wrap text-body leading-relaxed text-muted-foreground text-pretty">
                {item.description}
              </p>
            </AssetEditorialCard>
          ) : null}

          <AssetEditorialCard title={t`Output Info`}>
            <dl className="grid grid-cols-2 gap-y-2 text-label">
              <dt className="text-muted-foreground">{t`Assistant`}</dt>
              <dd className="text-end font-medium text-foreground">
                {bot?.name ?? t`Current Space`}
              </dd>
              <dt className="text-muted-foreground">{t`Format`}</dt>
              <dd className="text-end font-mono text-foreground">{item.extLabel}</dd>
              <dt className="text-muted-foreground">{t`File size`}</dt>
              <dd className="text-end font-mono tabular-nums text-foreground">
                {formatLibraryBytes(item.sizeBytes)}
              </dd>
              {item.artifact?.versionCount ? (
                <>
                  <dt className="text-muted-foreground">{t`Versions`}</dt>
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
