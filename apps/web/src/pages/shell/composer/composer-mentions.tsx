import { t as coreT } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { ComposerMention, SlashActionId } from "@opendesignbot/core";
import { BotAvatar } from "@opendesignbot/ui-web";
import {
  AudioLines,
  Film as Clapperboard,
  Clock,
  FileText,
  Film,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  LayoutGrid,
  LocateFixed,
  Palette,
  Paperclip,
  PenTool,
  Presentation,
  Puzzle,
  Video,
  Workflow,
  X,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { classifyChatFileSyncKind } from "../../../lib/loom/chat-canvas-sync-layout";
import { useLocatePendingAttachment } from "../../../lib/loom/loom-canvas-navigation";
import type { PendingAttachment } from "../chat/chat-shared";
import { FALLBACK_BOT_COLOR } from "../chat/chat-shared";

export function slashActionLabel(id: SlashActionId) {
  switch (id) {
    case "chat-settings":
      return coreT`Chat Settings`;
    case "settings-general":
      return coreT`Settings: General`;
    case "settings-usage":
      return coreT`Settings: Usage`;
  }
}

function LoomCardGlyph({ cardKind, size }: { cardKind?: string; size: number }) {
  switch (cardKind) {
    case "image":
      return <ImageIcon size={size} className="shrink-0 text-muted-foreground" />;
    case "video":
      return <Video size={size} className="shrink-0 text-muted-foreground" />;
    case "webpage":
      return <Globe size={size} className="shrink-0 text-muted-foreground" />;
    case "presentation":
      return <Presentation size={size} className="shrink-0 text-muted-foreground" />;
    case "storyboard":
      return <Clapperboard size={size} className="shrink-0 text-muted-foreground" />;
    case "sketch":
      return <PenTool size={size} className="shrink-0 text-muted-foreground" />;
    case "design-system":
      return <Palette size={size} className="shrink-0 text-muted-foreground" />;
    case "text":
      return <FileText size={size} className="shrink-0 text-muted-foreground" />;
    default:
      return <LayoutGrid size={size} className="shrink-0 text-muted-foreground" />;
  }
}

export function MentionOptionIcon({ mention }: { mention: ComposerMention }) {
  if (mention.kind === "canvas_card") {
    if (mention.previewUrl) {
      return (
        <img
          src={mention.previewUrl}
          alt={mention.name}
          className="size-7 rounded-md object-cover"
          loading="lazy"
        />
      );
    }
    return <LoomCardGlyph cardKind={mention.cardKind} size={15} />;
  }
  if (mention.kind === "library_asset") {
    if (mention.previewUrl) {
      return (
        <img
          src={mention.previewUrl}
          alt={mention.name}
          className="size-7 rounded-md object-cover"
          loading="lazy"
        />
      );
    }
    if (mention.cardKind === "design-system") {
      return <Palette size={15} className="shrink-0 text-muted-foreground" />;
    }
    return <FolderOpen size={15} className="shrink-0 text-muted-foreground" />;
  }
  if (mention.kind === "workflow") {
    return <Workflow size={15} className="shrink-0 text-muted-foreground" />;
  }
  if (mention.kind === "routine") {
    return <Clock size={16} className="shrink-0 text-muted-foreground" />;
  }
  if (mention.kind === "connector") {
    return <Puzzle size={16} className="shrink-0 text-muted-foreground" />;
  }
  if (mention.kind === "group") {
    return (
      <span
        // off-scale: glyph must fit the small icon dot
        className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent text-[9px] text-foreground/75"
      >
        G
      </span>
    );
  }
  if (mention.kind === "everyone") {
    return (
      <span
        // off-scale: glyph must fit the small icon dot
        className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-accent text-[9px] text-foreground/75"
      >
        @
      </span>
    );
  }
  return (
    <BotAvatar
      avatarSet={mention.avatarSet}
      color={mention.color ?? FALLBACK_BOT_COLOR}
      identity={mention.id}
      size={16}
    />
  );
}

const INLINE_AUDIO_EXT_RE = /\.(?:mp3|m4a|wav|ogg|aac|flac|opus|weba)$/i;

export function InlineAttachmentGlyph({ file, size = 14 }: { file: File; size?: number }) {
  const isAudio = file.type.startsWith("audio/") || INLINE_AUDIO_EXT_RE.test(file.name);
  const syncKind = classifyChatFileSyncKind(file.type, file.name);
  const isVideo = !isAudio && (syncKind === "video" || file.type.startsWith("video/"));
  const isDoc =
    syncKind === "text" ||
    syncKind === "page" ||
    file.type.startsWith("text/") ||
    file.type === "application/pdf";
  if (isAudio)
    return (
      <AudioLines
        size={size}
        strokeWidth={1.6}
        className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
      />
    );
  if (isVideo)
    return (
      <Film
        size={size}
        strokeWidth={1.6}
        className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
      />
    );
  if (isDoc)
    return (
      <FileText
        size={size}
        strokeWidth={1.6}
        className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
      />
    );
  return (
    <Paperclip
      size={size}
      strokeWidth={1.6}
      className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
    />
  );
}

function formatInlineFileMeta(file: File): string {
  const bytes = file.size;
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function InlineAttachmentHoverCard({
  attachment,
  anchorRect,
  onEnter,
  onLeave,
}: {
  attachment: PendingAttachment;
  anchorRect: DOMRect;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const { t } = useLingui();
  const locatePendingAttachment = useLocatePendingAttachment();
  const syncKind = classifyChatFileSyncKind(attachment.file.type, attachment.file.name);
  const canLocate = Boolean(locatePendingAttachment && (attachment.previewUrl || syncKind));
  const width = attachment.previewUrl ? 208 : 216;
  const left = Math.max(
    12,
    Math.min(anchorRect.left + anchorRect.width / 2 - width / 2, window.innerWidth - width - 12),
  );
  const top = Math.max(12, anchorRect.top - 10);
  const sizeLabel = formatInlineFileMeta(attachment.file);

  return createPortal(
    <div
      role="tooltip"
      data-testid="inline-attachment-hover-preview"
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      style={{ position: "fixed", left, top, width, transform: "translateY(-100%)", zIndex: 80 }}
      className="rounded-[12px] border border-[#E6E7EB] bg-popover/98 p-1.5 shadow-xl backdrop-blur-md dark:border-border dark:shadow-[0_14px_36px_rgba(0,0,0,0.45)]"
    >
      {attachment.previewUrl ? (
        <div className="overflow-hidden rounded-[8px] bg-muted ring-1 ring-black/5 dark:ring-white/10">
          <img
            src={attachment.previewUrl}
            alt={attachment.file.name}
            className="h-44 w-full object-cover"
          />
        </div>
      ) : null}
      <div className="mt-1.5 flex items-center justify-between gap-2 px-1 pb-0.5">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12px] font-medium leading-4 text-foreground">
            {attachment.file.name}
          </div>
          {sizeLabel ? (
            <div className="mt-0.5 font-mono text-[11px] leading-tight text-muted-foreground">
              {sizeLabel}
            </div>
          ) : null}
        </div>
        {canLocate && locatePendingAttachment ? (
          <button
            type="button"
            aria-label={t`Locate ${attachment.file.name} on canvas`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              void locatePendingAttachment(attachment);
            }}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title={t`Locate on canvas`}
          >
            <LocateFixed size={13} />
          </button>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

/** Compact inline attachment chip rendered in the leading flow for unanchored prop files. */
export function InlineAttachmentLeadingChip({
  attachment,
  label,
  onRemove,
  hidden = false,
  className,
}: {
  attachment: PendingAttachment;
  label: string;
  onRemove: (attachment: PendingAttachment) => void;
  hidden?: boolean;
  className?: string;
}) {
  const { t } = useLingui();
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const chipRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  const openPreview = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    const rect = chipRef.current?.getBoundingClientRect();
    if (rect) setAnchorRect(rect);
  };
  const scheduleClose = () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => setAnchorRect(null), 90);
  };

  if (attachment.previewUrl) {
    return (
      <>
        <span
          ref={chipRef}
          hidden={hidden}
          data-testid="inline-attachment-chip"
          onMouseEnter={openPreview}
          onMouseLeave={scheduleClose}
          className={`group relative inline-flex size-[42px] shrink-0 items-center justify-center rounded-[6px] border border-[#E6E7EB]/90 bg-[#F5F5F7] dark:border-border dark:bg-muted ${hidden ? "hidden" : ""} ${className ?? ""}`}
        >
          <img
            src={attachment.previewUrl}
            alt={attachment.file.name}
            className="size-full rounded-[5px] object-cover"
          />
          <button
            type="button"
            tabIndex={-1}
            aria-label={t`Remove ${attachment.file.name}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.stopPropagation();
              setAnchorRect(null);
              onRemove(attachment);
            }}
            className="absolute -end-[5px] -top-[5px] grid size-4 scale-90 place-items-center rounded-full bg-[#141518] text-white opacity-0 shadow-sm transition-[opacity,transform] duration-120 ease-out hover:bg-[#26282E] focus-visible:scale-100 focus-visible:opacity-100 group-hover:scale-100 group-hover:opacity-100 dark:bg-foreground dark:text-background"
          >
            <X size={10} strokeWidth={2.2} />
          </button>
        </span>
        {anchorRect ? (
          <InlineAttachmentHoverCard
            attachment={attachment}
            anchorRect={anchorRect}
            onEnter={openPreview}
            onLeave={scheduleClose}
          />
        ) : null}
      </>
    );
  }

  return (
    <>
      <span
        ref={chipRef}
        hidden={hidden}
        data-testid="inline-attachment-chip"
        onMouseEnter={openPreview}
        onMouseLeave={scheduleClose}
        className={`group relative inline-flex h-[26px] max-w-[180px] items-center gap-1 rounded-[6px] border border-[#E6E7EB]/70 bg-[#EFEFF2] px-2 text-[12px] font-medium leading-4 text-[#141518] transition-colors duration-120 ease-out hover:border-[#8E929B]/55 hover:bg-[#E6E7EB] dark:border-border dark:bg-muted dark:text-foreground dark:hover:bg-accent ${hidden ? "hidden" : ""} ${className ?? ""}`}
      >
        <InlineAttachmentGlyph file={attachment.file} size={14} />
        <span dir="auto" className="truncate whitespace-nowrap">
          {label}
        </span>
        <button
          type="button"
          tabIndex={-1}
          aria-label={t`Remove ${attachment.file.name}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            setAnchorRect(null);
            onRemove(attachment);
          }}
          className="absolute end-1 top-1/2 grid size-4 -translate-y-1/2 scale-90 place-items-center rounded-full bg-white text-[#141518] opacity-0 shadow-2xs ring-2 ring-[#E6E7EB] transition-[opacity,transform] duration-120 ease-out hover:bg-white focus-visible:scale-100 focus-visible:opacity-100 group-hover:scale-100 group-hover:opacity-100 dark:bg-card dark:text-foreground dark:ring-accent"
        >
          <X size={11} strokeWidth={2} />
        </button>
      </span>
      {anchorRect ? (
        <InlineAttachmentHoverCard
          attachment={attachment}
          anchorRect={anchorRect}
          onEnter={openPreview}
          onLeave={scheduleClose}
        />
      ) : null}
    </>
  );
}

/** Inline 26px tag pill (or external focus capsule) with hover-only close reveal. */
export function ComposerChip({
  icon,
  label,
  prefix,
  removeLabel,
  onRemove,
  variant = "default",
  className,
  ...props
}: {
  icon: ReactNode;
  label: string;
  prefix?: string;
  removeLabel?: string;
  onRemove?: () => void;
  variant?: "default" | "accent" | "focus";
} & ComponentProps<"span">) {
  if (variant === "focus") {
    return (
      <span
        {...props}
        className={`group inline-flex h-7 max-w-full cursor-default items-center gap-1.5 rounded-full border border-[#E6E7EB] bg-white/95 px-3 text-[12px] font-medium leading-4 text-[#141518] shadow-sm backdrop-blur-md transition-colors duration-120 ease-out hover:bg-white dark:border-border dark:bg-card/95 dark:text-foreground dark:hover:bg-card ${className ?? ""}`}
      >
        {icon}
        {prefix ? (
          <>
            <span className="shrink-0 text-[#5B5E66] dark:text-muted-foreground">{prefix}</span>
            <span className="shrink-0 text-[#8E929B] dark:text-muted-foreground/60">·</span>
          </>
        ) : null}
        <span dir="auto" className="truncate whitespace-nowrap font-medium">
          {label}
        </span>
        {onRemove ? (
          <button
            type="button"
            aria-label={removeLabel ?? label}
            onClick={onRemove}
            className="ml-0 inline-flex h-4 w-0 shrink-0 items-center justify-center overflow-hidden rounded-full text-[#5B5E66] opacity-0 transition-[opacity,width,margin] duration-120 ease-out hover:bg-[#EFEFF2] hover:text-[#141518] focus-visible:ml-0.5 focus-visible:w-4 focus-visible:opacity-100 group-hover:ml-0.5 group-hover:w-4 group-hover:opacity-100 group-focus-within:ml-0.5 group-focus-within:w-4 group-focus-within:opacity-100 dark:text-muted-foreground dark:hover:bg-muted dark:hover:text-foreground"
          >
            <X size={12} strokeWidth={1.8} />
          </button>
        ) : null}
      </span>
    );
  }

  return (
    <span
      {...props}
      className={`group relative inline-flex h-[26px] max-w-full cursor-default items-center gap-1 rounded-[6px] border border-[#E6E7EB]/70 bg-[#EFEFF2] px-2 text-[12px] font-medium leading-4 text-[#141518] transition-colors duration-120 ease-out hover:border-[#8E929B]/55 hover:bg-[#E6E7EB] dark:border-border dark:bg-muted dark:text-foreground dark:hover:bg-accent ${className ?? ""}`}
    >
      {icon}
      <span dir="auto" className="truncate whitespace-nowrap">
        {label}
      </span>
      {onRemove ? (
        <button
          type="button"
          aria-label={removeLabel ?? label}
          onClick={onRemove}
          className="absolute end-1 top-1/2 grid size-4 -translate-y-1/2 scale-90 place-items-center rounded-full bg-white text-[#141518] opacity-0 shadow-2xs ring-2 ring-[#E6E7EB] transition-[opacity,transform] duration-120 ease-out hover:bg-white focus-visible:scale-100 focus-visible:opacity-100 group-hover:scale-100 group-hover:opacity-100 dark:bg-card dark:text-foreground dark:ring-accent"
        >
          <X size={11} strokeWidth={2} />
        </button>
      ) : null}
    </span>
  );
}
