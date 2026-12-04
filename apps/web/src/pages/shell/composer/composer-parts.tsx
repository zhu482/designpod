import { useLingui } from "@lingui/react/macro";
import type { AgentSkillCatalogEntry } from "@rakazo/contracts";
import type { ComposerMention, SLASH_ACTIONS, SlashActionId } from "@rakazo/core";
import { mentionChipKey, truncateSlashDescription } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import {
  ArrowUp,
  AudioLines,
  BookmarkPlus,
  Clapperboard,
  Clock,
  FileText,
  Film,
  FolderOpen,
  Globe,
  ImageIcon,
  Lightbulb,
  LocateFixed,
  Palette,
  Paperclip,
  Plus,
  Presentation,
  Settings,
  Sparkles,
  Square,
  Video,
  Workflow,
  X,
} from "lucide-react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { IconTooltip } from "../../../components/IconTooltip";
import { classifyChatFileSyncKind } from "../../../lib/loom/chat-canvas-sync-layout";
import { useLocatePendingAttachment } from "../../../lib/loom/loom-canvas-navigation";
import type { PendingAttachment } from "../chat/chat-shared";
import { MentionOptionIcon, slashActionLabel } from "./composer-mentions";
import type { useHoldToTalk } from "./hold-to-talk";
import { HoldToTalkControls } from "./hold-to-talk";
import type { ComposerLoomCommand, ComposerLoomCommandIcon } from "./loom-composer-ecosystem";
import type { MentionPickerCategory, SlashPickerCategory } from "./use-composer-triggers";

const AUDIO_FILE_EXT_RE = /\.(?:mp3|m4a|wav|ogg|aac|flac|opus|weba)$/i;

function isAudioAttachment(file: File): boolean {
  return file.type.startsWith("audio/") || AUDIO_FILE_EXT_RE.test(file.name);
}

function formatShortAttachmentMeta(file: File): string {
  const cleanName = file.name.split("?")[0] ?? "";
  const dot = cleanName.lastIndexOf(".");
  const ext =
    dot > 0 && dot < cleanName.length - 1
      ? cleanName
          .slice(dot + 1)
          .toUpperCase()
          .slice(0, 6)
      : file.type.split("/").pop()?.toUpperCase().slice(0, 6) || "FILE";
  const bytes = file.size;
  if (!Number.isFinite(bytes) || bytes <= 0) return ext;
  const sizeLabel =
    bytes < 1024
      ? `${bytes} B`
      : bytes < 1024 * 1024
        ? `${Math.max(1, Math.round(bytes / 1024))} KB`
        : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${ext} · ${sizeLabel}`;
}

/** The files waiting to go with the next message, docked inside the composer's top strip. */
export function PendingAttachmentChips({
  attachments,
  onRemove,
  onAddMore,
  embedded = false,
}: {
  attachments: PendingAttachment[];
  onRemove: (attachment: PendingAttachment) => void;
  onAddMore?: () => void;
  embedded?: boolean;
}) {
  const { t } = useLingui();
  const locatePendingAttachment = useLocatePendingAttachment();
  if (!attachments.length) return null;
  return (
    <div
      data-testid="pending-attachments-strip"
      className={
        embedded
          ? "flex flex-wrap items-center gap-2"
          : "mb-1.5 flex flex-wrap items-center gap-2 px-4 pt-3"
      }
    >
      {attachments.map((attachment) => {
        if (attachment.previewUrl) {
          return (
            <div key={attachment.id} className="group relative shrink-0">
              {locatePendingAttachment ? (
                <IconTooltip label="在画布中定位">
                  <button
                    type="button"
                    aria-label={`在画布中定位 ${attachment.file.name}`}
                    onClick={() => void locatePendingAttachment(attachment)}
                    className="relative block size-12 overflow-hidden rounded-[10px] bg-muted ring-1 ring-border/75 transition-transform hover:scale-[1.03]"
                  >
                    <img
                      src={attachment.previewUrl}
                      alt={attachment.file.name}
                      className="size-full object-cover"
                    />
                    <span className="pointer-events-none absolute bottom-1 end-1 grid size-4 place-items-center rounded-full bg-background/85 text-foreground opacity-0 shadow-xs backdrop-blur-xs transition-opacity group-hover:opacity-100">
                      <LocateFixed size={10} strokeWidth={2} />
                    </span>
                  </button>
                </IconTooltip>
              ) : (
                <div className="size-12 overflow-hidden rounded-[10px] bg-muted ring-1 ring-border/75">
                  <img
                    src={attachment.previewUrl}
                    alt={attachment.file.name}
                    className="size-full object-cover"
                  />
                </div>
              )}
              <button
                type="button"
                aria-label={t`Remove ${attachment.file.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onRemove(attachment);
                }}
                className="absolute end-0.5 top-0.5 grid size-4 place-items-center rounded-full bg-foreground/80 text-background shadow-2xs transition-colors hover:bg-foreground"
              >
                <X size={10} strokeWidth={2.5} />
              </button>
            </div>
          );
        }

        const isAudio = isAudioAttachment(attachment.file);
        const syncKind = classifyChatFileSyncKind(attachment.file.type, attachment.file.name);
        const isVideo =
          !isAudio && (syncKind === "video" || attachment.file.type.startsWith("video/"));
        const isDoc =
          syncKind === "text" ||
          syncKind === "page" ||
          attachment.file.type.startsWith("text/") ||
          attachment.file.type === "application/pdf";

        const chipTone = isAudio ? "border-border/80 bg-accent/70" : "border-border/75 bg-muted/65";

        const fileCardBody = (
          <div className="flex min-w-0 flex-1 items-center gap-2 text-start">
            <span
              className={`grid size-7 shrink-0 place-items-center rounded-md ${
                isAudio
                  ? "bg-card/85 text-foreground shadow-2xs dark:bg-card/60"
                  : "bg-card/90 text-foreground/85 shadow-2xs"
              }`}
            >
              {isAudio ? (
                <AudioLines size={14} strokeWidth={1.9} />
              ) : isVideo ? (
                <Film size={14} strokeWidth={1.85} />
              ) : isDoc ? (
                <FileText size={14} strokeWidth={1.85} />
              ) : (
                <Paperclip size={14} strokeWidth={1.85} />
              )}
            </span>
            <span className="min-w-0 flex-1 text-start">
              <span
                className="block truncate text-label font-medium leading-tight text-foreground"
                dir="auto"
              >
                {attachment.file.name}
              </span>
              <span className="mt-0.5 block truncate font-mono text-caption leading-tight text-muted-foreground">
                {formatShortAttachmentMeta(attachment.file)}
              </span>
            </span>
            {syncKind && locatePendingAttachment ? (
              <LocateFixed
                size={12}
                strokeWidth={1.85}
                className="shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
              />
            ) : null}
          </div>
        );

        return (
          <div
            key={attachment.id}
            className={`group inline-flex h-12 max-w-[228px] shrink-0 items-center gap-1.5 rounded-[10px] border px-2.5 py-1.5 transition-colors ${chipTone}`}
          >
            {syncKind && locatePendingAttachment ? (
              <IconTooltip label="在画布中定位">
                <button
                  type="button"
                  aria-label={`在画布中定位 ${attachment.file.name}`}
                  onClick={() => void locatePendingAttachment(attachment)}
                  className="flex min-w-0 flex-1 items-center text-start"
                >
                  {fileCardBody}
                </button>
              </IconTooltip>
            ) : (
              fileCardBody
            )}
            <button
              type="button"
              aria-label={t`Remove ${attachment.file.name}`}
              onClick={(event) => {
                event.stopPropagation();
                onRemove(attachment);
              }}
              className="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
            >
              <X size={12} strokeWidth={2.2} />
            </button>
          </div>
        );
      })}
      {onAddMore ? (
        <IconTooltip label="继续添加附件">
          <button
            type="button"
            aria-label="继续添加附件"
            onClick={onAddMore}
            className="grid size-12 shrink-0 place-items-center rounded-[10px] border border-dashed border-border/90 text-muted-foreground transition-colors hover:border-foreground/50 hover:bg-muted/40 hover:text-foreground"
          >
            <Plus size={16} strokeWidth={1.9} />
          </button>
        </IconTooltip>
      ) : null}
    </div>
  );
}

/** The `@` list; compact Ethereal Mist popover anchored above the composer. */
const MENTION_CATEGORY_LABELS: Record<MentionPickerCategory, string> = {
  all: "全部",
  canvas: "画布",
  library: "资料库",
  workflow: "工作流",
  team: "协作",
};

const SLASH_CATEGORY_LABELS: Record<SlashPickerCategory, string> = {
  all: "全部",
  create: "画布创作",
  ecosystem: "生态闭环",
  skills: "创作技能",
  actions: "系统设置",
};

function LoomSlashIcon({ icon }: { icon: ComposerLoomCommandIcon }) {
  switch (icon) {
    case "image":
      return <ImageIcon size={14} strokeWidth={1.85} />;
    case "video":
      return <Video size={14} strokeWidth={1.85} />;
    case "webpage":
      return <Globe size={14} strokeWidth={1.85} />;
    case "presentation":
      return <Presentation size={14} strokeWidth={1.85} />;
    case "storyboard":
      return <Clapperboard size={14} strokeWidth={1.85} />;
    case "design-system":
      return <Palette size={14} strokeWidth={1.85} />;
    case "save-library":
      return <BookmarkPlus size={14} strokeWidth={1.85} />;
    case "workflow":
      return <Workflow size={14} strokeWidth={1.85} />;
    case "schedule":
      return <Clock size={14} strokeWidth={1.85} />;
    case "inspiration":
      return <Lightbulb size={14} strokeWidth={1.85} />;
    case "library":
      return <FolderOpen size={14} strokeWidth={1.85} />;
  }
}

/** The `@` list: Ethereal Mist popover for Loom canvas cards, library assets, workflows, and team. */
export function MentionPicker({
  listboxId,
  options,
  categories,
  category = "all",
  onCategoryChange,
  activeIndex,
  onPick,
  onHighlight,
}: {
  listboxId: string;
  options: ComposerMention[];
  categories?: readonly MentionPickerCategory[];
  category?: MentionPickerCategory;
  onCategoryChange?: (category: MentionPickerCategory) => void;
  activeIndex: number;
  onPick: (mention: ComposerMention) => void;
  onHighlight: (mention: ComposerMention) => void;
}) {
  const { t } = useLingui();
  // Options sharing a name are told apart by their kind and visible subtitle. Bot and group
  // subtitles already name their kind; routine and connector subtitles do not.
  const nameCounts = new Map<string, number>();
  for (const { name } of options) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  const kindLabels: Partial<Record<ComposerMention["kind"], string>> = {
    routine: t`Routine`,
    connector: t`Connector`,
  };
  return (
    <div
      id={listboxId}
      role="listbox"
      aria-label={t`Mentions`}
      data-testid="mention-picker"
      className="mb-2 w-full max-w-[340px] overflow-hidden rounded-[16px] border border-border/75 bg-popover/95 p-1.5 shadow-[0_14px_36px_rgba(20,21,24,0.12)] backdrop-blur-md animate-in fade-in-0 slide-in-from-bottom-1 duration-150 motion-reduce:animate-none dark:shadow-[0_14px_36px_rgba(0,0,0,0.45)]"
    >
      {categories && categories.length > 1 && onCategoryChange ? (
        <div className="mb-1 flex flex-wrap items-center gap-1 border-b border-border/60 px-1 pb-1.5">
          {categories.map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onCategoryChange(cat)}
                className={`rounded-full px-2.5 py-0.5 text-label font-medium transition-colors ${
                  active
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                }`}
              >
                {MENTION_CATEGORY_LABELS[cat]}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="px-2 py-1 text-label font-medium text-muted-foreground">
          上下文引用与协作成员
        </div>
      )}
      <div className="rk-scroll flex max-h-[260px] flex-col gap-0.5 overflow-y-auto">
        {options.map((mention, index) => {
          const optionId = `${listboxId}-option-${index}`;
          const highlighted = index === activeIndex;
          const details =
            (nameCounts.get(mention.name) ?? 0) > 1
              ? [kindLabels[mention.kind], mention.subtitle].filter(Boolean).join(", ")
              : "";
          return (
            <button
              id={optionId}
              key={mentionChipKey(mention)}
              type="button"
              role="option"
              aria-selected={highlighted}
              aria-label={details ? t`@${mention.name}, ${details}` : t`@${mention.name}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPick(mention)}
              // Opening the list under a stationary pointer must not steal the keyboard highlight.
              onMouseMove={() => onHighlight(mention)}
              className={`flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-start transition-colors ${
                highlighted ? "bg-accent/75 text-foreground" : "hover:bg-muted/70"
              }`}
            >
              <span
                className={`grid size-7 shrink-0 place-items-center overflow-hidden rounded-md ${
                  highlighted ? "bg-card shadow-2xs" : "bg-muted/85"
                }`}
              >
                <MentionOptionIcon mention={mention} />
              </span>
              <span className="min-w-0 flex-1">
                <span
                  dir="auto"
                  className="block truncate text-body-sm font-semibold text-foreground"
                >
                  @{mention.name}
                </span>
                {mention.subtitle ? (
                  <span dir="auto" className="block truncate text-label text-muted-foreground">
                    {mention.subtitle}
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The `/` list: grouped Ethereal Mist popover for Loom canvas creation, ecosystem actions, skills, & settings. */
export function SlashPicker({
  listboxId,
  activeIndex,
  onHighlight,
  createCommands = [],
  ecosystemCommands = [],
  skills,
  actions,
  hasBothGroups = false,
  categories,
  category = "all",
  onCategoryChange,
  onLoomCommand,
  onSkill,
  onAction,
}: {
  listboxId: string;
  activeIndex: number;
  onHighlight: (key: string) => void;
  createCommands?: readonly ComposerLoomCommand[];
  ecosystemCommands?: readonly ComposerLoomCommand[];
  skills: AgentSkillCatalogEntry[];
  actions: ReadonlyArray<(typeof SLASH_ACTIONS)[number]>;
  hasBothGroups?: boolean;
  categories?: readonly SlashPickerCategory[];
  category?: SlashPickerCategory;
  onCategoryChange?: (category: SlashPickerCategory) => void;
  onLoomCommand?: (command: ComposerLoomCommand) => void;
  onSkill: (skill: AgentSkillCatalogEntry) => void;
  onAction: (action: SlashActionId) => void;
}) {
  const { t } = useLingui();
  const visibleTabs: readonly SlashPickerCategory[] =
    categories && categories.length > 1
      ? categories
      : hasBothGroups
        ? ["all", "skills", "actions"]
        : [];
  const createCount = createCommands.length;
  const ecosystemStart = createCount;
  const skillStart = ecosystemStart + ecosystemCommands.length;
  const actionStart = skillStart + skills.length;

  const renderLoomCommand = (cmd: ComposerLoomCommand, index: number) => {
    const highlighted = index === activeIndex;
    return (
      <button
        id={`${listboxId}-option-${index}`}
        key={cmd.id}
        type="button"
        role="option"
        aria-selected={highlighted}
        aria-label={cmd.label}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onLoomCommand?.(cmd)}
        onMouseMove={() => onHighlight(`loom:${cmd.id}`)}
        className={`flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-start transition-colors ${
          highlighted ? "bg-accent/75 text-foreground" : "hover:bg-muted/70"
        }`}
      >
        <span
          className={`grid size-7 shrink-0 place-items-center rounded-md ${
            highlighted ? "bg-card text-foreground shadow-2xs" : "bg-muted/85 text-foreground/80"
          }`}
        >
          <LoomSlashIcon icon={cmd.icon} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span className="truncate text-body-sm font-semibold text-foreground">{cmd.label}</span>
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
              {cmd.command}
            </span>
          </span>
          <span className="block truncate text-label text-muted-foreground">{cmd.description}</span>
        </span>
      </button>
    );
  };

  return (
    <div
      id={listboxId}
      role="listbox"
      aria-label={t`Command menu`}
      data-testid="slash-picker"
      className="mb-2 w-full max-w-[360px] overflow-hidden rounded-[16px] border border-border/75 bg-popover/95 p-1.5 shadow-[0_14px_36px_rgba(20,21,24,0.12)] backdrop-blur-md animate-in fade-in-0 slide-in-from-bottom-1 duration-150 motion-reduce:animate-none dark:shadow-[0_14px_36px_rgba(0,0,0,0.45)]"
    >
      {visibleTabs.length > 1 && onCategoryChange ? (
        <div className="mb-1 flex flex-wrap items-center gap-1 border-b border-border/60 px-1 pb-1.5">
          {visibleTabs.map((tab) => {
            const active = category === tab;
            return (
              <button
                key={tab}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onCategoryChange(tab)}
                className={`rounded-full px-2.5 py-0.5 text-label font-medium transition-colors ${
                  active
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                }`}
              >
                {SLASH_CATEGORY_LABELS[tab]}
              </button>
            );
          })}
        </div>
      ) : null}
      <div className="rk-scroll flex max-h-[280px] flex-col gap-0.5 overflow-y-auto">
        {createCommands.length > 0 ? (
          <>
            {category === "all" && visibleTabs.length > 1 ? (
              <div className="px-2 pb-0.5 pt-1 text-[11px] font-medium text-muted-foreground">
                画布创作
              </div>
            ) : null}
            {createCommands.map((cmd, idx) => renderLoomCommand(cmd, idx))}
          </>
        ) : null}
        {ecosystemCommands.length > 0 ? (
          <>
            {category === "all" && visibleTabs.length > 1 ? (
              <div className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium text-muted-foreground">
                生态闭环
              </div>
            ) : null}
            {ecosystemCommands.map((cmd, idx) => renderLoomCommand(cmd, ecosystemStart + idx))}
          </>
        ) : null}
        {skills.length > 0 && category === "all" && visibleTabs.length > 1 ? (
          <div className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium text-muted-foreground">
            创作技能
          </div>
        ) : null}
        {skills.map((skill, skillIdx) => {
          const index = skillStart + skillIdx;
          const highlighted = index === activeIndex;
          return (
            <button
              id={`${listboxId}-option-${index}`}
              key={skill.id}
              type="button"
              role="option"
              aria-selected={highlighted}
              aria-label={t`Skill ${skill.name}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onSkill(skill)}
              onMouseMove={() => onHighlight(`skill:${skill.id}`)}
              className={`flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-start transition-colors ${
                highlighted ? "bg-accent/75 text-foreground" : "hover:bg-muted/70"
              }`}
            >
              <span
                className={`grid size-7 shrink-0 place-items-center rounded-md ${
                  highlighted
                    ? "bg-card text-foreground shadow-2xs"
                    : "bg-muted/85 text-muted-foreground"
                }`}
              >
                <Sparkles size={14} strokeWidth={1.85} />
              </span>
              <span className="min-w-0 flex-1">
                <span
                  dir="auto"
                  className="block truncate text-body-sm font-semibold text-foreground"
                >
                  {skill.name}
                </span>
                <span dir="auto" className="block truncate text-label text-muted-foreground">
                  {truncateSlashDescription(skill.description)}
                </span>
              </span>
            </button>
          );
        })}
        {actions.length > 0 && category === "all" && visibleTabs.length > 1 ? (
          <div className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium text-muted-foreground">
            系统设置
          </div>
        ) : null}
        {actions.map((action, actionIndex) => {
          const label = slashActionLabel(action.id);
          const index = actionStart + actionIndex;
          const highlighted = index === activeIndex;
          return (
            <button
              id={`${listboxId}-option-${index}`}
              key={action.id}
              type="button"
              role="option"
              aria-selected={highlighted}
              aria-label={label}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onAction(action.id)}
              onMouseMove={() => onHighlight(`action:${action.id}`)}
              className={`flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-start transition-colors ${
                highlighted ? "bg-accent/75 text-foreground" : "hover:bg-muted/70"
              }`}
            >
              <span
                className={`grid size-7 shrink-0 place-items-center rounded-md ${
                  highlighted
                    ? "bg-card text-foreground shadow-2xs"
                    : "bg-muted/85 text-muted-foreground"
                }`}
              >
                <Settings size={14} strokeWidth={1.8} />
              </span>
              <span className="min-w-0 flex-1 truncate text-body-sm font-semibold text-foreground">
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Hold-to-talk, Send, and while a reply runs, Stop (plus Queue Send when content is ready). */
export function ComposerActions({
  actionsRef,
  talk,
  running,
  canQueueSend = false,
  showTalk,
  talkDisabled,
  sendDisabled,
  stopDisabled,
  sendColors,
  modelPicker,
  onSend,
  onStop,
}: {
  actionsRef: RefObject<HTMLDivElement | null>;
  expanded?: boolean;
  talk: ReturnType<typeof useHoldToTalk>;
  running: boolean;
  /** When true while running, show a Queue Send pill beside Stop. */
  canQueueSend?: boolean;
  /** Hold-to-talk shows beside Send while the draft is empty. */
  showTalk: boolean;
  talkDisabled: boolean;
  sendDisabled: boolean | undefined;
  stopDisabled: boolean;
  /** Optional custom bubble palette override; defaults to Obsidian primary anchor. */
  sendColors?: { background: string; foreground: string };
  modelPicker?: ReactNode;
  onSend: () => void;
  onStop: () => void;
}) {
  const { t } = useLingui();
  const sendStyle = sendColors
    ? ({
        "--chat-user": sendColors.background,
        "--chat-user-foreground": sendColors.foreground,
      } as CSSProperties)
    : undefined;
  // Empty drafts stay quiet; ready drafts display the unified Obsidian anchor (unless overridden).
  const sendClassName = `shrink-0 rounded-full shadow-[0_4px_12px_rgba(20,21,24,0.18)] transition-all active:scale-95 disabled:bg-primary-disabled disabled:text-foreground/30 disabled:opacity-100 disabled:shadow-none ${
    sendColors
      ? "bg-chat-user text-chat-user-foreground hover:bg-chat-user/90"
      : "bg-primary text-primary-foreground hover:bg-primary-hover"
  }`;
  return (
    <div ref={actionsRef} className="flex shrink-0 items-center gap-2">
      {talk.recording?.locked ? null : modelPicker}
      {talk.recording?.locked ? (
        <HoldToTalkControls talk={talk} />
      ) : (
        <>
          {showTalk ? <HoldToTalkControls talk={talk} disabled={talkDisabled} /> : null}
          {running ? (
            <>
              {canQueueSend ? (
                <Button
                  size="sm"
                  data-testid="composer-queue-send-btn"
                  aria-label="加入队列"
                  title="加入发送队列（回车）"
                  disabled={sendDisabled}
                  onClick={onSend}
                  style={sendStyle}
                  className={`h-8 gap-1 rounded-full px-3 text-[12.5px] font-medium ${sendClassName}`}
                >
                  <ArrowUp size={13} strokeWidth={2.3} />
                  <span>排队</span>
                </Button>
              ) : null}
              <Button
                size="icon"
                aria-label={t`Stop`}
                disabled={stopDisabled}
                onClick={onStop}
                className="shrink-0 rounded-full bg-primary text-primary-foreground shadow-[0_4px_12px_rgba(20,21,24,0.18)] transition-all hover:bg-primary-hover active:scale-95"
              >
                <Square size={11} strokeWidth={0} fill="currentColor" />
              </Button>
            </>
          ) : (
            <Button
              size="icon"
              aria-label={t`Send`}
              disabled={sendDisabled}
              onClick={onSend}
              style={sendStyle}
              className={sendClassName}
            >
              <ArrowUp size={16} strokeWidth={2.2} />
            </Button>
          )}
        </>
      )}
    </div>
  );
}
