import type { DailyReportKind } from "@loom/contracts/inspiration";
import {
  Bookmark,
  Check,
  Copy,
  ExternalLink,
  Layers,
  Loader2,
  Newspaper,
  Sparkles,
} from "lucide-react";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { resolveInspirationImageUrl } from "../../../lib/loom/loom-api-client";
import {
  AssetEditorialCard,
  AssetPrimaryButton,
  AssetSecondaryButton,
  AssetTagPills,
  LoomAssetPreviewModal,
} from "./LoomAssetPreviewModal";

export interface NewsReaderArticle {
  readonly id: string;
  readonly category: DailyReportKind;
  readonly title: string;
  readonly titleAlt?: string | undefined;
  readonly summary: string;
  readonly summaryAlt?: string | undefined;
  readonly bodyMarkdown?: string | undefined;
  readonly sourceName: string;
  readonly sourceMark?: string | undefined;
  readonly sourceBg?: string | undefined;
  readonly sourceFg?: string | undefined;
  readonly kicker?: string | undefined;
  readonly timeLabel?: string | undefined;
  readonly href?: string | undefined;
  readonly thumbnail?: string | undefined;
  readonly why?: string | undefined;
  readonly take?: string | undefined;
  readonly lang?: "zh" | "en" | "other" | undefined;
}

function renderInlineMarkdown(text: string): ReactNode {
  // Parse [label](url), **bold**, and `code` safely into React nodes
  const pattern = /(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*\*[^*]+\*\*|`[^`]+`)/g;
  const parts = text.split(pattern);
  return parts.map((part, idx) => {
    const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(part);
    if (linkMatch) {
      return (
        <a
          key={idx}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-foreground underline decoration-border underline-offset-2 transition-colors hover:decoration-foreground"
        >
          {linkMatch[1]}
        </a>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={idx} className="rounded bg-muted px-1 py-0.5 font-mono text-[12px] text-foreground">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function EditorialMarkdownBody({ markdown }: { readonly markdown: string }) {
  const lines = markdown.split("\n");
  const blocks: ReactNode[] = [];
  let listBuffer: string[] = [];

  const flushList = (keyPrefix: string) => {
    if (listBuffer.length === 0) return;
    blocks.push(
      <ul key={`ul-${keyPrefix}`} className="my-2.5 space-y-1.5 pl-4">
        {listBuffer.map((item, i) => (
          <li key={i} className="list-disc text-[13.5px] leading-[1.7] text-foreground/88">
            {renderInlineMarkdown(item)}
          </li>
        ))}
      </ul>,
    );
    listBuffer = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(String(idx));
      return;
    }
    if (line.startsWith("- ") || line.startsWith("* ")) {
      listBuffer.push(line.slice(2).trim());
      return;
    }
    flushList(String(idx));

    if (line === "---") {
      blocks.push(<hr key={`hr-${idx}`} className="my-4 border-border/50" />);
      return;
    }
    if (line.startsWith("# ")) {
      // Skip duplicate H1 since modal already renders headline
      if (idx <= 2) return;
      blocks.push(
        <h2 key={`h1-${idx}`} className="mt-5 text-[18px] font-semibold text-foreground">
          {renderInlineMarkdown(line.slice(2))}
        </h2>,
      );
      return;
    }
    if (line.startsWith("## ")) {
      blocks.push(
        <h3
          key={`h2-${idx}`}
          className="mt-5 border-b border-border/40 pb-1.5 text-[16px] font-semibold text-foreground"
        >
          {renderInlineMarkdown(line.slice(3))}
        </h3>,
      );
      return;
    }
    if (line.startsWith("### ")) {
      blocks.push(
        <h4 key={`h3-${idx}`} className="mt-4 text-[14.5px] font-semibold text-foreground">
          {renderInlineMarkdown(line.slice(4))}
        </h4>,
      );
      return;
    }
    if (line.startsWith("#### ")) {
      blocks.push(
        <h5 key={`h4-${idx}`} className="mt-3 text-[13.5px] font-semibold text-foreground">
          {renderInlineMarkdown(line.slice(5))}
        </h5>,
      );
      return;
    }
    if (line.startsWith("> ")) {
      blocks.push(
        <blockquote
          key={`bq-${idx}`}
          className="my-2.5 rounded-r-xl border-l-2 border-[#C7BEDB] bg-[#F4F2F7]/65 px-3.5 py-2 text-[13px] leading-relaxed text-muted-foreground dark:border-border dark:bg-muted/40"
        >
          {renderInlineMarkdown(line.slice(2))}
        </blockquote>,
      );
      return;
    }
    if (line.startsWith("|") && line.endsWith("|")) {
      const cells = line
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      if (cells.every((c) => /^[-:]+$/.test(c))) return;
      blocks.push(
        <div
          key={`tr-${idx}`}
          className="my-1 grid gap-2 rounded-lg bg-muted/35 px-3 py-1.5 text-[12px] text-foreground/85"
          style={{ gridTemplateColumns: `repeat(${Math.min(cells.length, 5)}, minmax(0, 1fr))` }}
        >
          {cells.slice(0, 5).map((cell, ci) => (
            <span key={ci} className={ci === 0 ? "font-medium text-foreground" : "text-muted-foreground"}>
              {renderInlineMarkdown(cell)}
            </span>
          ))}
        </div>,
      );
      return;
    }
    blocks.push(
      <p key={`p-${idx}`} className="my-2 text-[14px] leading-[1.75] text-foreground/90">
        {renderInlineMarkdown(line)}
      </p>,
    );
  });

  flushList("end");
  return <div className="space-y-1">{blocks}</div>;
}

export function LoomNewsDetailModal({
  article,
  onClose,
  onPrev,
  onNext,
  onChatAboutArticle,
  onAddToCanvas,
  onSaveToLibrary,
}: {
  readonly article: NewsReaderArticle | null;
  readonly onClose: () => void;
  readonly onPrev?: (() => void) | undefined;
  readonly onNext?: (() => void) | undefined;
  readonly onChatAboutArticle: (article: NewsReaderArticle) => void;
  readonly onAddToCanvas?: ((article: NewsReaderArticle) => Promise<void> | void) | undefined;
  readonly onSaveToLibrary?: ((article: NewsReaderArticle) => Promise<void> | void) | undefined;
}) {
  const [imgBroken, setImgBroken] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [addingCanvas, setAddingCanvas] = useState(false);
  const [addedCanvas, setAddedCanvas] = useState(false);
  const [savingLibrary, setSavingLibrary] = useState(false);
  const [savedLibrary, setSavedLibrary] = useState(false);

  useEffect(() => {
    setImgBroken(false);
    setCopiedSummary(false);
    setAddingCanvas(false);
    setAddedCanvas(false);
    setSavingLibrary(false);
    setSavedLibrary(false);
  }, [article?.id]);

  if (!article) return null;

  const isLongReport = Boolean(article.bodyMarkdown && article.bodyMarkdown.length > 0);
  const categoryLabel = article.category === "ai" ? "AI 与模型" : "设计与创意";
  const badgeText = article.kicker ? `${categoryLabel} · ${article.kicker}` : categoryLabel;
  const thumbSrc = resolveInspirationImageUrl(article.thumbnail);
  const showThumb = Boolean(thumbSrc && !imgBroken);

  const subtitleSpecs = [article.sourceName, article.timeLabel].filter((x): x is string =>
    Boolean(x && x.trim()),
  );

  const tags = [
    categoryLabel,
    article.sourceName,
    article.kicker,
    article.lang === "en" ? "英文原源" : article.lang === "zh" ? "中文原源" : undefined,
  ].filter((x): x is string => Boolean(x && x.trim()));

  const handleCopySummary = async () => {
    const text = isLongReport
      ? `# ${article.title}\n\n${article.bodyMarkdown}`
      : [article.title, article.summary, article.href ? `原文：${article.href}` : ""]
          .filter(Boolean)
          .join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleAddCanvas = async () => {
    if (!onAddToCanvas || addingCanvas) return;
    setAddingCanvas(true);
    try {
      await onAddToCanvas(article);
      setAddedCanvas(true);
    } finally {
      setAddingCanvas(false);
    }
  };

  const handleSaveLib = async () => {
    if (!onSaveToLibrary || savingLibrary) return;
    setSavingLibrary(true);
    try {
      await onSaveToLibrary(article);
      setSavedLibrary(true);
    } finally {
      setSavingLibrary(false);
    }
  };

  const renderEditorialStage = (isFullscreen = false) => (
    <div
      className={`rk-scroll flex h-full w-full items-start justify-center overflow-y-auto ${
        isFullscreen ? "px-8 py-14" : "px-7 pb-16 pt-16"
      }`}
    >
      <article
        className={`w-full rounded-2xl border border-white/85 bg-card/95 p-7 shadow-[0_14px_40px_rgba(20,21,24,0.06)] backdrop-blur-md dark:border-border ${
          isFullscreen ? "max-w-3xl" : isLongReport ? "max-w-[680px]" : "max-w-[620px]"
        }`}
      >
        {/* Source & Category Header */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold shadow-[0_2px_6px_rgba(20,21,24,0.08)]"
              style={{
                backgroundColor: article.sourceBg || "#141518",
                color: article.sourceFg || "#ffffff",
              }}
            >
              {article.sourceMark || article.sourceName.slice(0, 2)}
            </span>
            <span className="text-[13px] font-medium text-foreground">{article.sourceName}</span>
            <span className="text-muted-foreground/50">·</span>
            <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
              <span
                className={`size-1.5 rounded-full ${
                  article.category === "ai" ? "bg-[#F0B699]" : "bg-[#C7BEDB]"
                }`}
              />
              {categoryLabel}
            </span>
          </div>
          {article.timeLabel ? (
            <span className="font-mono text-[12px] tabular-nums text-muted-foreground">
              {article.timeLabel}
            </span>
          ) : null}
        </div>

        {/* Cover Image */}
        {showThumb ? (
          <div className="mb-5 overflow-hidden rounded-xl bg-muted/60">
            <img
              src={thumbSrc}
              alt={article.title}
              onError={() => setImgBroken(true)}
              className="max-h-[300px] w-full object-cover"
            />
          </div>
        ) : null}

        {/* Headline */}
        <h2 className="text-[22px] font-semibold leading-[1.35] tracking-[-0.02em] text-foreground">
          {article.title}
        </h2>
        {article.titleAlt && article.titleAlt !== article.title ? (
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
            {article.titleAlt}
          </p>
        ) : null}

        {/* Editorial Body */}
        <div className="mt-5 space-y-4 border-t border-border/50 pt-5">
          {isLongReport && article.bodyMarkdown ? (
            <EditorialMarkdownBody markdown={article.bodyMarkdown} />
          ) : article.summary ? (
            <p className="whitespace-pre-wrap text-[14px] leading-[1.75] text-foreground/90">
              {article.summary}
            </p>
          ) : (
            <div className="flex items-center gap-2 rounded-xl bg-muted/50 px-4 py-3 text-[13px] text-muted-foreground">
              <Newspaper className="size-4 shrink-0" strokeWidth={1.7} />
              <span>该来源仅提供标题与链接，点击右侧「发给 AI 深聊解读」或打开原文阅读全文。</span>
            </div>
          )}

          {!isLongReport && article.summaryAlt && article.summaryAlt !== article.summary ? (
            <p className="rounded-xl bg-muted/35 px-4 py-3 text-[13px] leading-relaxed text-muted-foreground">
              {article.summaryAlt}
            </p>
          ) : null}

          {!isLongReport && article.why ? (
            <div className="rounded-xl border border-[#C7BEDB]/35 bg-[#F4F2F7]/75 px-4 py-3 dark:border-border dark:bg-muted/40">
              <div className="mb-1 text-[11px] font-semibold text-foreground/80">为什么值得关注</div>
              <p className="text-[13px] leading-relaxed text-foreground/85">{article.why}</p>
            </div>
          ) : null}

          {!isLongReport && article.take && article.take !== article.summary ? (
            <div className="rounded-xl border border-[#F0B699]/35 bg-[#FFF6F0]/75 px-4 py-3 dark:border-border dark:bg-muted/40">
              <div className="mb-1 text-[11px] font-semibold text-foreground/80">编辑要点</div>
              <p className="text-[13px] leading-relaxed text-foreground/85">{article.take}</p>
            </div>
          ) : null}
        </div>

        {/* Source Footer Link inside Stage */}
        {article.href ? (
          <div className="mt-6 flex items-center justify-between border-t border-border/45 pt-4">
            <span className="max-w-[70%] truncate font-mono text-[11px] text-muted-foreground">
              {article.href.replace(/^https?:\/\//i, "")}
            </span>
            <a
              href={article.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full bg-muted/80 px-3 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-muted"
            >
              <span>阅读原文</span>
              <ExternalLink className="size-3.5" strokeWidth={1.8} />
            </a>
          </div>
        ) : null}
      </article>
    </div>
  );

  return (
    <LoomAssetPreviewModal
      open={Boolean(article)}
      itemKey={article.id}
      title={article.title}
      subtitleSpecs={subtitleSpecs}
      categoryBadge={badgeText}
      stageBadgeLeft={article.sourceName}
      stageBadgeRight={article.timeLabel}
      stageMode="fullbleed"
      allowZoom={false}
      allowFullscreen={true}
      stageContent={renderEditorialStage(false)}
      fullscreenContent={renderEditorialStage(true)}
      onPrev={onPrev}
      onNext={onNext}
      prevLabel="上一篇"
      nextLabel="下一篇"
      onClose={onClose}
      primaryAction={
        <AssetPrimaryButton
          onClick={() => {
            onChatAboutArticle(article);
            onClose();
          }}
        >
          <Sparkles className="size-4" strokeWidth={1.8} />
          <span>发给 AI 深聊解读</span>
        </AssetPrimaryButton>
      }
      secondaryActions={
        <div className="grid grid-cols-2 gap-2">
          <AssetSecondaryButton
            disabled={!onAddToCanvas || addingCanvas}
            active={addedCanvas}
            onClick={() => void handleAddCanvas()}
          >
            {addingCanvas ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : addedCanvas ? (
              <Check className="size-3.5 text-[#2E9E5B]" strokeWidth={2.2} />
            ) : (
              <Layers className="size-3.5" strokeWidth={1.8} />
            )}
            <span>{addedCanvas ? "已加入画布" : "加入画布"}</span>
          </AssetSecondaryButton>
          <AssetSecondaryButton
            disabled={!onSaveToLibrary || savingLibrary}
            active={savedLibrary}
            onClick={() => void handleSaveLib()}
          >
            {savingLibrary ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : savedLibrary ? (
              <Check className="size-3.5 text-[#2E9E5B]" strokeWidth={2.2} />
            ) : (
              <Bookmark className="size-3.5" strokeWidth={1.8} />
            )}
            <span>{savedLibrary ? "已存资料库" : "存入资料库"}</span>
          </AssetSecondaryButton>
        </div>
      }
      footerLeft={<span>来源 · {article.sourceName}</span>}
      footerRight={
        article.href ? (
          <a
            href={article.href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium text-foreground transition-colors hover:text-foreground/75"
          >
            <span>在原站点阅读</span>
            <ExternalLink className="size-3" strokeWidth={1.8} />
          </a>
        ) : null
      }
    >
      <AssetEditorialCard
        title={isLongReport ? "简报导览" : "导读摘要"}
        action={
          <button
            type="button"
            onClick={() => void handleCopySummary()}
            className="inline-flex items-center gap-1 rounded-full bg-card px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground shadow-[0_1px_4px_rgba(20,21,24,0.05)] transition-colors hover:text-foreground"
          >
            {copiedSummary ? (
              <>
                <Check className="size-3 text-[#2E9E5B]" strokeWidth={2.2} />
                <span className="text-[#2E9E5B]">已复制</span>
              </>
            ) : (
              <>
                <Copy className="size-3" strokeWidth={1.8} />
                <span>{isLongReport ? "复制全文" : "复制摘要"}</span>
              </>
            )}
          </button>
        }
      >
        <p className="whitespace-pre-wrap text-[13px] leading-[1.65] text-foreground/85">
          {article.summary || "点击「发给 AI 深聊解读」可让助手为你提炼核心观点与落地启发。"}
        </p>
      </AssetEditorialCard>

      {tags.length > 0 ? <AssetTagPills tags={tags} /> : null}
    </LoomAssetPreviewModal>
  );
}
