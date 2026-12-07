import { useLingui } from "@lingui/react/macro";
import { onLoomCanvasEvent } from "@loom/canvas-workbench/events";
import { useTimeout } from "@opendesignbot/chat-ui/hooks";
import type { AgentSkillCatalogEntry, ThreadMessage } from "@opendesignbot/contracts";
import type { ComposerMention, ComposerMentionRange, SlashActionId } from "@opendesignbot/core";
import {
  composerMentionsForPrompt,
  composerSelectedMentions,
  mentionChipKey,
  newClientId,
  replyAttachment,
  resolveComposerMentionEdit,
  resolveMentionPickerKey,
  serializeComposerPrompt,
  updateComposerMentionBindings,
} from "@opendesignbot/core";
import { Button, Popover, PopoverContent, PopoverTrigger } from "@opendesignbot/ui-web";
import {
  CircleDot,
  FileText,
  Image as ImageIcon,
  Layers,
  Palette,
  Plus,
  Puzzle,
  Sparkles,
  Zap,
} from "lucide-react";
import type { ClipboardEvent, ComponentProps, ReactNode, RefObject } from "react";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { useCallSession } from "../../../lib/calls/call-session";
import { TRANSCRIPT_CONTENT_PADDING } from "../../../lib/chat/transcript-layout";
import { attachmentPickerAccept } from "../../../lib/composer/attachment-picker-accept";
import {
  appendComposerDraftText,
  beginComposerDraftSubmission,
  keepComposerRetryNonce,
  readComposerDraft,
  readComposerDraftBindings,
  readComposerRetryNonce,
  replaceComposerDraft,
  settleComposerDraftSubmission,
  subscribeComposerDraftAccepted,
  subscribeComposerDraftReplaced,
  subscribeComposerOffer,
  writeComposerDraft,
  writeComposerRetryNonce,
} from "../../../lib/composer/composer-draft";
import { isFilePaste } from "../../../lib/composer/pending-attachments";
import type { ArtifactTarget } from "../../../lib/pages/artifact-open";
import { usePageSession } from "../../../lib/pages/pages";
import { hasOpenDialog } from "../../../lib/platform/has-open-dialog";
import { useEventListener } from "../../../lib/use-event-listener";
import { ComposerReplyPreview } from "../chat/chat-context";
import type { PendingAttachment } from "../chat/chat-shared";
import { previewMessageText } from "../chat/chat-shared";
import { isApplePlatform, isEditableTarget, primaryModifier } from "../shell-shortcuts";
import { ComposerError } from "./composer-error";
import { ComposerChip, InlineAttachmentLeadingChip } from "./composer-mentions";
import { ComposerActions, MentionPicker, SlashPicker } from "./composer-parts";
import { HoldToTalkStrip, useHoldToTalk } from "./hold-to-talk";
import type { InlineAttachmentBinding, InlineTokenBinding } from "./inline-attachments";
import {
  buildInlinePillToken,
  findSafeComposerMentionQuery,
  formatInlineAttachmentLabel,
  INLINE_TOKEN_SENTINEL,
  insertInlineAttachmentTokens,
  insertInlineTokens,
  reconcileInlineTokens,
  removeInlineAttachmentById,
  removeInlineToken,
  resolveInlineTokenEdit,
  serializeComposerSkillsPrompt,
  serializeDraftWithInlineAttachments,
  shiftInlineTokensDuringComposition,
  snapCaretAroundInlineAttachments,
  stripInlineAttachmentsForStorage,
} from "./inline-attachments";
import type { ComposerLoomCommand } from "./loom-composer-ecosystem";
import type { ComposerInputElement } from "./rich-inline-editor";
import { RichInlineEditor } from "./rich-inline-editor";
import { useComposerFileDrop } from "./use-composer-file-drop";
import { useComposerLayout } from "./use-composer-layout";
import { useComposerTriggers } from "./use-composer-triggers";

export const LARGE_PASTE_THRESHOLD = 4_000;

const ATTACHMENT_ACCEPT = attachmentPickerAccept(navigator.userAgent);
const COMPOSER_TEXT =
  "loom-no-scrollbar whitespace-pre-wrap break-words pt-[7px] pb-[3px] pl-[3px] pr-[7px] text-[14px] leading-[22px]";
function FocusChipThumbnail({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  if (failed) {
    return (
      <ImageIcon
        size={14}
        strokeWidth={1.6}
        className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
        aria-hidden="true"
      />
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      onError={() => setFailed(true)}
      className="size-[18px] shrink-0 rounded-[4px] bg-muted object-cover ring-1 ring-black/10 dark:ring-white/15"
    />
  );
}

const ComposerBody = memo(function Composer({
  artifactTarget,
  activeName,
  running,
  disabled,
  pendingAttachments,
  attachmentNotice,
  sendError,
  imageConfirmation,
  onDraftEdited,
  onDraftTextChange,
  onOpenModels,
  onOpenConnections,
  onOpenBilling,
  runError,
  runErrorId,
  onRunErrorPresented,
  onDismissError,
  onRetryRun,
  sending,
  onAttachmentPick,
  onRemoveAttachment,
  onSend,
  onStop,
  phoneCallsEnabled,
  dictationTranscribe,
  replyTarget,
  replyQuote,
  replyTargetName,
  onClearReply,
  mentionTargets,
  agentSkills,
  loomCommands,
  onSlashOpen,
  onSlashAction,
  onLoomCommandAction,
  draftKey,
  enterToSend,
  sendColors,
  modelPicker,
  docked = false,
  embedded = false,
  onPickDesignSystem,
  onImportFigma,
  onTeachTask,
  placeholderOverride,
  contextChips,
  inlineContextChips,
  focusedProject,
  onDismissFocusedProject,
  queueSlot,
  queueOnRunning = false,
}: {
  activeName?: string;
  running: boolean;
  disabled?: boolean;
  pendingAttachments: PendingAttachment[];
  attachmentNotice: string | null;
  sendError: string | null;
  imageConfirmation?: boolean;
  onDraftEdited?: () => void;
  onDraftTextChange?: (text: string) => void;
  onOpenModels: () => void;
  onOpenConnections: () => void;
  onOpenBilling: () => void;
  runError: string | null;
  runErrorId: string | null;
  onRunErrorPresented: (runId: string) => void;
  onDismissError: () => void;
  /** Present while the failed reply on screen can run again. */
  onRetryRun?: () => void;
  sending: boolean;
  onAttachmentPick: (files: FileList | readonly File[] | null) => boolean;
  onRemoveAttachment: (attachment: PendingAttachment) => void;
  onSend: (
    text: string,
    mentions: ComposerMention[],
    clientNonce: string,
    imageHandling?: "file",
  ) => Promise<boolean>;
  onStop: () => Promise<void>;
  phoneCallsEnabled?: boolean;
  /** Hold-to-talk falls back to the voice provider's transcription; undefined while unknown. */
  dictationTranscribe?: boolean;
  artifactTarget: ArtifactTarget;
  replyTarget?: ThreadMessage | null;
  replyQuote?: string | null;
  replyTargetName?: string;
  onClearReply?: () => void;
  mentionTargets?: ComposerMention[];
  agentSkills?: AgentSkillCatalogEntry[];
  loomCommands?: readonly ComposerLoomCommand[];
  onSlashOpen?: () => void;
  onSlashAction?: (action: SlashActionId) => void;
  onLoomCommandAction?: (command: ComposerLoomCommand) => void;
  draftKey: string;
  enterToSend: boolean;
  /** The bot's color, as your messages to it wear it; the send button matches them. */
  sendColors?: { background: string; foreground: string };
  /** The chat's model, shown beside Send when the person turned that on. */
  modelPicker?: ReactNode;
  /** Floating over an open page instead of sitting under the chat. */
  docked?: boolean;
  /** Compact mode when rendered inside a narrow floating card (e.g. side Agent Dock). */
  embedded?: boolean;
  onPickDesignSystem?: () => void;
  onImportFigma?: () => void;
  onTeachTask?: () => void;
  placeholderOverride?: string;
  contextChips?: ReadonlyArray<{
    id: string;
    label: string;
    variant?: "default" | "focus" | "accent";
    testId?: string;
    icon?: ReactNode;
    previewUrl?: string;
    removeLabel?: string;
    onRemove?: () => void;
  }>;
  inlineContextChips?: ReadonlyArray<{
    id: string;
    label: string;
    variant?: "default" | "focus" | "accent";
    testId?: string;
    icon?: ReactNode;
    removeLabel?: string;
    onRemove?: () => void;
  }>;
  focusedProject?: { id: string; title: string } | null;
  onDismissFocusedProject?: () => void;
  queueSlot?: ReactNode;
  queueOnRunning?: boolean;
}) {
  const { t } = useLingui();
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [composition, setComposition] = useState<{
    text: string;
    bindings: ReturnType<typeof readComposerDraftBindings>;
    attachments: InlineTokenBinding[];
  }>(() => ({
    text: readComposerDraft(draftKey),
    bindings: readComposerDraftBindings(draftKey),
    attachments: [],
  }));
  const autoInsertedSlashRef = useRef<{ start: number; end: number } | null>(null);
  const skillTokenSeqRef = useRef(0);
  const lastCaretRef = useRef<ComposerMentionRange | null>(null);
  const hasLeadingChipsRef = useRef(false);
  const pendingReferenceInsertRef = useRef<ComposerMentionRange | null>(null);
  const knownInlineRefIdsRef = useRef<Set<string>>(
    new Set((inlineContextChips ?? []).map((chip) => chip.id)),
  );
  const [largePaste, setLargePaste] = useState<{
    text: string;
    before: typeof composition;
    start: number;
    end: number;
  } | null>(null);
  const draft = composition.text;
  useEffect(() => {
    onDraftTextChange?.(draft);
  }, [draft, onDraftTextChange]);
  const mentionBindings = composition.bindings;
  const attachmentBindings = composition.attachments;
  const compositionRef = useRef(composition);
  compositionRef.current = composition;
  const selectedMentions = useMemo(
    () => composerSelectedMentions(mentionBindings),
    [mentionBindings],
  );
  const editSelections = useRef<ComposerMentionRange[]>([]);
  function rememberSelection(field: ComposerInputElement) {
    const range = { start: field.selectionStart, end: field.selectionEnd };
    lastCaretRef.current = range;
    editSelections.current = [range, ...editSelections.current].slice(0, 3);
  }
  function resolveInsertionRange(explicit?: ComposerMentionRange): ComposerMentionRange {
    const current = compositionRef.current;
    const maxLen = current.text.length;
    const field = textareaRef.current;
    let rawStart: number;
    let rawEnd: number;
    if (explicit) {
      rawStart = explicit.start;
      rawEnd = explicit.end;
    } else if (field) {
      rawStart = field.selectionStart;
      rawEnd = field.selectionEnd;
    } else if (lastCaretRef.current) {
      rawStart = lastCaretRef.current.start;
      rawEnd = lastCaretRef.current.end;
    } else {
      rawStart = maxLen;
      rawEnd = maxLen;
    }
    const start = Math.max(0, Math.min(rawStart, maxLen));
    const end = Math.max(start, Math.min(rawEnd, maxLen));
    if (start === end) {
      const snapped = snapCaretAroundInlineAttachments(start, end, undefined, current.attachments);
      if (snapped) return snapped;
    }
    return { start, end };
  }
  function commitComposition(
    next: {
      text: string;
      bindings: typeof composition.bindings;
      attachments?: InlineTokenBinding[];
    },
    persist = true,
  ) {
    setLargePaste(null);
    const prev = compositionRef.current;
    const resolvedAttachments =
      next.attachments !== undefined
        ? next.attachments
        : prev.attachments.length === 0
          ? []
          : resolveInlineTokenEdit(prev.text, next.text, prev.attachments).tokens;
    const full = {
      text: next.text,
      bindings: next.bindings,
      attachments: resolvedAttachments,
    };
    compositionRef.current = full;
    setComposition(full);
    editSelections.current = [];
    if (persist) {
      const clean = stripInlineAttachmentsForStorage(full.text, full.bindings, full.attachments);
      writeComposerDraft(draftKey, clean.text, undefined, clean.bindings);
    }
  }
  /** False when the words went to this chat's saved draft because it is no longer shown. */
  function appendDictation(text: string): boolean {
    if (!mountedRef.current || draftKeyRef.current !== draftKey) {
      // The chat changed while the words were transcribed; they wait in its draft for review.
      appendComposerDraftText(draftKey, text);
      return false;
    }
    const current = compositionRef.current.text;
    editSelections.current = [{ start: current.length, end: current.length }];
    updateDraft(current ? `${current} ${text}` : text);
    return true;
  }
  const pendingCaret = useRef<ComposerMentionRange | null>(null);
  const completedSelection = useRef<number | null>(null);
  function placeInlineSkillOrCommand(
    kind: "skill" | "command",
    item:
      | { kind: "skill"; skill: AgentSkillCatalogEntry }
      | { kind: "command"; command: ComposerLoomCommand },
    base: { text: string; bindings: typeof composition.bindings; caret: number },
  ) {
    const autoSlash = autoInsertedSlashRef.current;
    autoInsertedSlashRef.current = null;
    const prevTokens = compositionRef.current.attachments;
    let workingText = base.text;
    let workingMentions = base.bindings;
    let workingTokens = resolveInlineTokenEdit(
      compositionRef.current.text,
      base.text,
      prevTokens,
    ).tokens;
    let insertAt = base.caret;
    // Strip the temporary space that openSkillPicker() prepended before "/" so mid-sentence pills
    // keep symmetric 4px inline margins on both sides.
    if (
      autoSlash &&
      autoSlash.end - autoSlash.start === 2 &&
      autoSlash.start === insertAt - 1 &&
      workingText[insertAt - 1] === " "
    ) {
      const cutAt = insertAt - 1;
      workingText = `${workingText.slice(0, cutAt)}${workingText.slice(insertAt)}`;
      workingMentions = workingMentions.map((m) =>
        m.start >= insertAt ? { ...m, start: m.start - 1, end: m.end - 1 } : m,
      );
      workingTokens = workingTokens.map((t) =>
        t.start >= insertAt ? { ...t, start: t.start - 1, end: t.end - 1 } : t,
      );
      insertAt = cutAt;
    }

    // Only keep the very first skill/command at index 0 of a token-free, chip-free draft
    // in the leading slot (preserving placeholder & start-of-draft editing ergonomics).
    // Every subsequent item or any mid-draft cursor position anchors inline at the exact cursor,
    // so both skills and canvas commands stack infinitely in exact insertion order.
    if (insertAt === 0 && workingTokens.length === 0 && !hasLeadingChipsRef.current) {
      commitComposition({
        text: workingText,
        bindings: workingMentions,
        attachments: workingTokens,
      });
      pendingCaret.current = { start: 0, end: 0 };
      lastCaretRef.current = { start: 0, end: 0 };
      return;
    }

    skillTokenSeqRef.current += 1;
    const tokenSpec =
      item.kind === "skill"
        ? {
            kind: "skill" as const,
            id: `skill:${item.skill.id}:${skillTokenSeqRef.current}`,
            skill: item.skill,
            token: buildInlinePillToken(item.skill.name),
            label: item.skill.name,
          }
        : {
            kind: "command" as const,
            id: `cmd:${item.command.id}:${skillTokenSeqRef.current}`,
            command: item.command,
            token: buildInlinePillToken(item.command.label),
            label: item.command.label,
          };
    const inserted = insertInlineTokens(
      workingText,
      insertAt,
      insertAt,
      workingMentions,
      workingTokens,
      [tokenSpec],
    );
    commitComposition({
      text: inserted.text,
      bindings: inserted.mentions,
      attachments: inserted.tokens,
    });
    pendingCaret.current = { start: inserted.caret, end: inserted.caret };
    lastCaretRef.current = { start: inserted.caret, end: inserted.caret };
  }

  const {
    knownMentions,
    setMentionQuery,
    setMentionHighlightKey,
    setSlashQuery,
    clearSlashQuery,
    slashQuery,
    selectedSkill,
    selectedSkills,
    setSelectedSkill,
    setSelectedSkills,
    selectedLoomCommand,
    selectedLoomCommands,
    setSelectedLoomCommand,
    setSelectedLoomCommands,
    updatePickers,
    updateSlashQuery,
    insertMention,
    insertSkill,
    insertLoomCommand,
    runSlashAction,
    removeSkill,
    removeLoomCommand,
    mentionListboxId,
    slashListboxId,
    mentionOptions,
    mentionCategories,
    mentionCategory,
    setMentionCategory,
    activeMentionIndex,
    mentionPickerOpen,
    slashCreateCommands,
    slashEcosystemCommands,
    slashSkillOptions,
    slashActionOptions,
    slashHasBothGroups,
    slashCategories,
    slashCategory,
    setSlashCategory,
    showSlashPicker,
    slashOptionKeys,
    setSlashHighlightKey,
    activeSlashIndex,
    activeOptionId,
    pickSlashOption,
  } = useComposerTriggers({
    draft,
    mentionBindings,
    inlineTokens: attachmentBindings,
    selectedMentions,
    mentionTargets,
    agentSkills,
    loomCommands,
    getField: () => textareaRef.current,
    pendingCaret,
    markEdited,
    commitComposition,
    onSlashOpen,
    onSlashAction,
    onLoomCommandAction: (command, caret) => {
      if (command.id === "pick-design-system") {
        pendingReferenceInsertRef.current = { start: caret, end: caret };
        lastCaretRef.current = { start: caret, end: caret };
      }
      onLoomCommandAction?.(command);
    },
    onSkillPicked: (skill, next) =>
      placeInlineSkillOrCommand("skill", { kind: "skill", skill }, next),
    onLoomCommandPicked: (command, next) =>
      placeInlineSkillOrCommand("command", { kind: "command", command }, next),
  });
  const agentSkillsRef = useRef(agentSkills);
  agentSkillsRef.current = agentSkills;
  useEffect(
    () =>
      onLoomCanvasEvent("loom:select-composer-skill", (detail) => {
        const targetName = detail?.skillName?.trim();
        if (!targetName) return;
        const matched = (agentSkillsRef.current ?? []).find(
          (skill) => skill.name.trim().toLowerCase() === targetName.toLowerCase(),
        );
        const entry: AgentSkillCatalogEntry = matched ?? {
          id: `builtin:${targetName}`,
          name: targetName,
          description: detail.description ?? "",
          source: "builtin",
          readOnly: true,
        };
        clearSlashQuery();
        setSelectedSkills((prev) => [...prev, entry]);
        const cur = compositionRef.current;
        const field = textareaRef.current;
        const caret =
          field && document.activeElement === field ? field.selectionStart : cur.text.length;
        placeInlineSkillOrCommand(
          "skill",
          { kind: "skill", skill: entry },
          {
            text: cur.text,
            bindings: cur.bindings,
            caret,
          },
        );
        window.setTimeout(() => textareaRef.current?.focus(), 40);
      }),
    [clearSlashQuery, setSelectedSkills],
  );

  const onCall = useCallSession() !== null;
  const talk = useHoldToTalk({
    transcribe: dictationTranscribe,
    disabled: disabled || onCall || !phoneCallsEnabled,
    onText: (text) => {
      // Dictation rides the typed-message path: the words land in the draft and
      // the normal send carries them, with its nonce, edit guards and recovery.
      // Words added to a draft, a skill or attachments wait for the user to review
      // and send; an armed reply or an open page is context and still sends.
      const reviewFirst =
        compositionRef.current.text.trim().length > 0 ||
        selectedSkill !== null ||
        selectedLoomCommand !== null ||
        pendingAttachments.length > 0;
      if (!appendDictation(text) || reviewFirst) return;
      const clientNonce = newClientId();
      retryNonce.current = clientNonce;
      queuedDictation.current = editRevision.current;
      setDictationSendDue(editRevision.current);
    },
  });

  const editRevision = useRef(0);
  useEffect(
    () =>
      subscribeComposerDraftAccepted(draftKey, (text) => {
        if (compositionRef.current.text === text)
          commitComposition({ text: "", bindings: [] }, false);
        setMentionQuery(null);
        setSlashQuery(null);
      }),
    [draftKey],
  );
  // A draft rewritten from elsewhere (late dictation or a left chat's recovered send) shows
  // here, so the next edit keeps it.
  useEffect(
    () => subscribeComposerDraftReplaced(draftKey, (text) => showReplacedDraft.current(text)),
    [draftKey],
  );
  // Read through a ref: the subscription outlives the render whose pickers state it would see.
  const showReplacedDraft = useRef((_text: string) => {});
  showReplacedDraft.current = (text) => {
    // An edit like typing: a send still in flight must not restore its older text over it.
    markEdited();
    const bindings = readComposerDraftBindings(draftKey);
    commitComposition({ text, bindings }, false);
    // The pickers follow the new text, as after an edit, with the caret at its end.
    updatePickers(text, text.length, text.length, bindings);
  };
  // An open page rewrites what this chat sends (pageReply), so it is part of the payload.
  const pageSession = usePageSession();
  const dock = pageSession?.dock ?? noDock;
  const openPageId = useSyncExternalStore(dock.subscribe, () => dock.get().page?.id ?? null);
  // A draft reloaded without edits may still belong to a send whose answer never
  // came; its nonce is stored beside it. Anything that would change the next
  // payload (attachments, an armed reply, an open page) disqualifies the stored nonce.
  const [storedRetryNonce] = useState(() =>
    pendingAttachments.length === 0 && !replyTarget && openPageId === null
      ? readComposerRetryNonce(draftKey)
      : null,
  );
  const retryNonce = useRef(storedRetryNonce);
  // Opening or closing a page counts as an edit, like a reply change.
  const previousPageId = useRef(openPageId);
  useEffect(() => {
    if (previousPageId.current === openPageId) return;
    previousPageId.current = openPageId;
    markEdited();
  }, [openPageId]);
  const replyId = replyTarget?.id ?? null;
  const quote = replyTarget ? (replyQuote ?? null) : null;
  const previousReply = useRef({ id: replyId, quote });
  useEffect(() => {
    if (previousReply.current.id !== replyId || previousReply.current.quote !== quote) {
      markEdited();
      previousReply.current = { id: replyId, quote };
    }
  }, [replyId, quote, onDraftEdited]);
  // The words must reach the committed draft before send() reads it, so the
  // send waits one render for the state appendDictation just queued.
  // The due send holds the edit revision the dictation left.
  const [dictationSendDue, setDictationSendDue] = useState<number | null>(null);
  // The same due revision for send(), which reads it after its own await.
  const queuedDictation = useRef<number | null>(null);
  // A dictation that finishes while an earlier send is in flight waits for it;
  // any edit in the meantime cancels the automatic send. It runs after the
  // reply effect above, so a reply armed in the same commit counts as an edit.
  useEffect(() => {
    if (dictationSendDue === null || sending) return;
    setDictationSendDue(null);
    queuedDictation.current = null;
    if (editRevision.current === dictationSendDue) void send();
  }, [dictationSendDue, sending]);
  const [leadingLayout, setLeadingLayout] = useState<{
    topPx: number;
    indentPx: number;
    minHeightPx: number;
  }>({
    topPx: 0,
    indentPx: 0,
    minHeightPx: 0,
  });
  const boundAttachmentIds = useMemo(
    () =>
      new Set(
        attachmentBindings
          .filter((b): b is InlineAttachmentBinding => b.kind === "attachment")
          .map((b) => b.attachmentId),
      ),
    [attachmentBindings],
  );
  const anchoredSkillCountById = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of attachmentBindings) {
      if (b.kind === "skill") {
        counts.set(b.skill.id, (counts.get(b.skill.id) ?? 0) + 1);
      }
    }
    return counts;
  }, [attachmentBindings]);
  const leadingSkills = useMemo(() => {
    const remaining = new Map(anchoredSkillCountById);
    const out: AgentSkillCatalogEntry[] = [];
    for (const skill of selectedSkills) {
      const count = remaining.get(skill.id) ?? 0;
      if (count > 0) {
        remaining.set(skill.id, count - 1);
      } else {
        out.push(skill);
      }
    }
    return out;
  }, [selectedSkills, anchoredSkillCountById]);
  const anchoredCommandCountById = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of attachmentBindings) {
      if (b.kind === "command") {
        counts.set(b.command.id, (counts.get(b.command.id) ?? 0) + 1);
      }
    }
    return counts;
  }, [attachmentBindings]);
  const leadingCommands = useMemo(() => {
    const remaining = new Map(anchoredCommandCountById);
    const out: ComposerLoomCommand[] = [];
    for (const command of selectedLoomCommands) {
      const count = remaining.get(command.id) ?? 0;
      if (count > 0) {
        remaining.set(command.id, count - 1);
      } else {
        out.push(command);
      }
    }
    return out;
  }, [selectedLoomCommands, anchoredCommandCountById]);
  const anchoredRefIds = useMemo(
    () =>
      new Set(
        attachmentBindings
          .filter(
            (b): b is Extract<InlineTokenBinding, { kind: "reference" }> => b.kind === "reference",
          )
          .map((b) => b.refId),
      ),
    [attachmentBindings],
  );
  const leadingInlineChips = useMemo(
    () => (inlineContextChips ?? []).filter((chip) => !anchoredRefIds.has(chip.id)),
    [inlineContextChips, anchoredRefIds],
  );
  const unanchoredAttachments = useMemo(
    () => pendingAttachments.filter((att) => !boundAttachmentIds.has(att.id)),
    [pendingAttachments, boundAttachmentIds],
  );
  const unanchoredAttachmentLabels = useMemo(() => {
    const used = new Set(
      attachmentBindings
        .filter((b): b is InlineAttachmentBinding => b.kind === "attachment")
        .map((b) => b.label),
    );
    return unanchoredAttachments.map((att) => {
      const { label } = formatInlineAttachmentLabel(att, used);
      used.add(label);
      return label;
    });
  }, [attachmentBindings, unanchoredAttachments]);
  const hasLeadingChips =
    leadingSkills.length > 0 ||
    leadingCommands.length > 0 ||
    leadingInlineChips.length > 0 ||
    unanchoredAttachments.length > 0;
  hasLeadingChipsRef.current = hasLeadingChips;
  const leadingChipsSignature = [
    ...leadingSkills.map((s, idx) => `${s.id}:${idx}`),
    ...leadingCommands.map((c, idx) => `${c.id}:${idx}`),
    ...leadingInlineChips.map((c) => `${c.id}:${c.label}`),
    ...unanchoredAttachments.map((a, i) => `${a.id}:${unanchoredAttachmentLabels[i] ?? ""}`),
  ].join("|");

  const hasLeadingImages = useMemo(
    () =>
      unanchoredAttachments.some(
        (att) => Boolean(att.previewUrl) || att.file.type.startsWith("image/"),
      ),
    [unanchoredAttachments],
  );
  const composerRichTextClass =
    "loom-no-scrollbar block max-h-[214px] min-h-[32px] w-full overflow-y-auto whitespace-pre-wrap break-words pt-[7px] pb-[3px] pl-[3px] pr-[7px] text-[14px] leading-[22px] text-foreground outline-none selection:bg-[#141518]/[0.14] dark:selection:bg-foreground/22";
  const {
    textareaRef,
    onTextareaScroll,
    leadingScrollRef,
    attachButtonRef,
    composerActionsRef,
    composerBarRef,
    composerFieldRef,
    expanded,
  } = useComposerLayout(
    draft,
    hasLeadingChips || (contextChips?.length ?? 0) > 0 || pendingAttachments.length > 0,
    `${leadingLayout.topPx}:${leadingLayout.indentPx}:${leadingLayout.minHeightPx}:${attachmentBindings.length}`,
  );

  useLayoutEffect(() => {
    if (!hasLeadingChips || talk.recording !== null) {
      setLeadingLayout((prev) =>
        prev.topPx === 0 && prev.indentPx === 0 && prev.minHeightPx === 0
          ? prev
          : { topPx: 0, indentPx: 0, minHeightPx: 0 },
      );
      return;
    }
    const container = leadingScrollRef.current;
    if (!container) return;

    const measure = () => {
      const parentRect = container.getBoundingClientRect();
      if (parentRect.width === 0) return;
      const children = Array.from(container.children).filter(
        (el): el is HTMLElement =>
          el instanceof HTMLElement && !el.hidden && el.getBoundingClientRect().width > 0,
      );
      if (children.length === 0) {
        setLeadingLayout((prev) =>
          prev.topPx === 0 && prev.indentPx === 0 && prev.minHeightPx === 0
            ? prev
            : { topPx: 0, indentPx: 0, minHeightPx: 0 },
        );
        return;
      }
      const first = children[0]!;
      const last = children[children.length - 1]!;
      const firstRect = first.getBoundingClientRect();
      const lastRect = last.getBoundingClientRect();
      const relTop = Math.max(0, Math.round(lastRect.top - firstRect.top));
      const relRight = Math.max(0, Math.round(lastRect.right - parentRect.left));
      const contentBottom =
        Math.ceil(lastRect.bottom - parentRect.top) + (hasLeadingImages ? 6 : 4);
      const next =
        parentRect.width - relRight < 68
          ? {
              topPx: Math.max(0, Math.round(lastRect.bottom - parentRect.top)) + 4,
              indentPx: 0,
              minHeightPx: Math.max(contentBottom + 26, hasLeadingImages ? 52 : 32),
            }
          : {
              topPx: relTop,
              indentPx: relRight + 6,
              minHeightPx: Math.max(contentBottom, hasLeadingImages ? 52 : 32),
            };
      setLeadingLayout((prev) =>
        prev.topPx === next.topPx &&
        prev.indentPx === next.indentPx &&
        prev.minHeightPx === next.minHeightPx
          ? prev
          : next,
      );
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [hasLeadingChips, hasLeadingImages, leadingChipsSignature, talk.recording, leadingScrollRef]);
  // Cmd/Ctrl+D in the message field dictates hands-free, like a keyboard press on the mic button,
  // and sends once pressed again. The field hides while recording, so the key is heard window-wide.
  const dictateKey = useRef({ talk, available: false });
  dictateKey.current = {
    talk,
    available: Boolean(phoneCallsEnabled) && !disabled && !onCall && draft.trim().length === 0,
  };
  useEventListener(window, "keydown", (event) => {
    if (event.repeat || event.altKey || event.shiftKey || event.key?.toLowerCase() !== "d") return;
    if (!primaryModifier(event, isApplePlatform())) return;
    const { talk, available } = dictateKey.current;
    if (talk.recording) {
      // Pressed while typing elsewhere, it belongs to that field rather than this recording.
      if (!talk.recording.locked || talk.transcribing) return;
      if (isEditableTarget(event.target) || hasOpenDialog(document)) return;
      event.preventDefault();
      talk.submit();
    } else if (available && document.activeElement === textareaRef.current) {
      event.preventDefault();
      talk.startHandsFree();
    }
  });
  useLayoutEffect(() => {
    if (pendingCaret.current === null) return;
    const selection = pendingCaret.current;
    pendingCaret.current = null;
    lastCaretRef.current = selection;
    completedSelection.current = selection.start === selection.end ? selection.start : null;
    textareaRef.current?.focus();
    textareaRef.current?.setSelectionRange(selection.start, selection.end);
  });
  // A reply button on the open page adds its text here for the user to send, about that page
  // rather than a message picked before it.
  const clearReply = useRef(onClearReply);
  clearReply.current = onClearReply;
  const appendOffered = useRef((_text: string) => {});
  appendOffered.current = (text: string) => {
    clearReply.current?.();
    const current = compositionRef.current.text;
    editSelections.current = [{ start: current.length, end: current.length }];
    const next = current.trim() ? `${current.trimEnd()} ${text}` : text;
    updateDraft(next);
    pendingCaret.current = { start: next.length, end: next.length };
  };
  useEffect(
    () => pageSession?.subscribeReply((text) => appendOffered.current(text)),
    [pageSession],
  );
  // An app card in this chat offers its text the same way.
  useEffect(
    () => subscribeComposerOffer(draftKey, (text) => appendOffered.current(text)),
    [draftKey],
  );
  const [replyAnnouncement, setReplyAnnouncement] = useState("");
  // What the live region currently holds — a send disarming the reply clears
  // "reply" text, while an explicit cancel must keep "Reply cancelled".
  const replyAnnouncementKind = useRef<"reply" | "cancelled" | null>(null);
  const prevReplyTarget = useRef<ThreadMessage | null>(null);
  const [fieldset, setFieldset] = useState<HTMLFieldSetElement | null>(null);
  const { fileDragActive, fileDropOverlay } = useComposerFileDrop({
    docked,
    composer: fieldset,
    disabled,
    onDropFiles: pickAttachments,
  });
  const plainDraftWithoutTokens = useMemo(
    () => stripInlineAttachmentsForStorage(draft, mentionBindings, attachmentBindings).text,
    [draft, mentionBindings, attachmentBindings],
  );
  const canSend =
    plainDraftWithoutTokens.trim().length > 0 ||
    selectedSkills.length > 0 ||
    selectedLoomCommands.some((cmd) => Boolean(cmd.allowEmptySubmit)) ||
    pendingAttachments.length > 0;

  function markEdited() {
    setLargePaste(null);
    onDraftEdited?.();
    editRevision.current += 1;
    retryNonce.current = null;
    writeComposerRetryNonce(draftKey, null);
  }

  const draftKeyRef = useRef(draftKey);
  draftKeyRef.current = draftKey;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const pendingInlineInsertRef = useRef<{
    start: number;
    end: number;
    prevIds: Set<string>;
  } | null>(null);
  const knownAttachmentIdsRef = useRef<Set<string>>(
    new Set(pendingAttachments.map((att) => att.id)),
  );

  useLayoutEffect(() => {
    const validIds = new Set(pendingAttachments.map((att) => att.id));
    const cur = compositionRef.current;

    // 1. Prune attachment tokens whose attachment was removed externally (e.g. after send or discard).
    const staleIds = cur.attachments
      .filter(
        (b): b is InlineAttachmentBinding =>
          b.kind === "attachment" && !validIds.has(b.attachmentId),
      )
      .map((b) => b.attachmentId);
    let workingText = cur.text;
    let workingMentions = cur.bindings;
    let workingAttachments = cur.attachments;
    let changed = false;
    for (const staleId of staleIds) {
      const removed = removeInlineAttachmentById(
        workingText,
        workingMentions,
        workingAttachments,
        staleId,
      );
      workingText = removed.text;
      workingMentions = removed.mentions;
      workingAttachments = removed.attachments;
      changed = true;
    }

    // 2. Insert tokens inline for attachments added via paste / picker / drop OR external actions
    //    such as canvas "Add to chat" so both paths share the identical RichInlineAttachmentWidget.
    const boundIds = new Set(
      workingAttachments
        .filter((b): b is InlineAttachmentBinding => b.kind === "attachment")
        .map((b) => b.attachmentId),
    );
    const pendingInsert = pendingInlineInsertRef.current;
    if (pendingInsert) {
      const newlyAdded = pendingAttachments.filter(
        (att) => !pendingInsert.prevIds.has(att.id) && !boundIds.has(att.id),
      );
      if (newlyAdded.length > 0) {
        pendingInlineInsertRef.current = null;
        const inserted = insertInlineAttachmentTokens(
          workingText,
          pendingInsert.start,
          pendingInsert.end,
          workingMentions,
          workingAttachments,
          newlyAdded,
        );
        workingText = inserted.text;
        workingMentions = inserted.mentions;
        workingAttachments = inserted.attachments;
        pendingCaret.current = { start: inserted.caret, end: inserted.caret };
        changed = true;
      }
    } else {
      const externallyAdded = pendingAttachments.filter(
        (att) => !knownAttachmentIdsRef.current.has(att.id) && !boundIds.has(att.id),
      );
      if (externallyAdded.length > 0) {
        const insertRange = resolveInsertionRange();
        const inserted = insertInlineAttachmentTokens(
          workingText,
          insertRange.start,
          insertRange.end,
          workingMentions,
          workingAttachments,
          externallyAdded,
        );
        workingText = inserted.text;
        workingMentions = inserted.mentions;
        workingAttachments = inserted.attachments;
        pendingCaret.current = { start: inserted.caret, end: inserted.caret };
        lastCaretRef.current = { start: inserted.caret, end: inserted.caret };
        changed = true;
      }
    }

    knownAttachmentIdsRef.current = validIds;

    if (changed) {
      commitComposition(
        { text: workingText, bindings: workingMentions, attachments: workingAttachments },
        true,
      );
    }
  }, [pendingAttachments]);

  // Anchor newly added inline context chips (e.g. + -> 选择设计规范, or "引用到对话") right at the cursor,
  // and prune reference tokens when removed externally (e.g. cleared after send).
  useLayoutEffect(() => {
    const chips = inlineContextChips ?? [];
    const validIds = new Set(chips.map((chip) => chip.id));
    const cur = compositionRef.current;
    let workingText = cur.text;
    let workingMentions = cur.bindings;
    let workingTokens = cur.attachments;
    let changed = false;

    const staleRefIds = workingTokens
      .filter(
        (b): b is Extract<InlineTokenBinding, { kind: "reference" }> =>
          b.kind === "reference" && !validIds.has(b.refId),
      )
      .map((b) => b.id);
    for (const staleTokenId of staleRefIds) {
      const removed = removeInlineToken(
        workingText,
        workingMentions,
        workingTokens,
        (t) => t.id === staleTokenId,
      );
      workingText = removed.text;
      workingMentions = removed.mentions;
      workingTokens = removed.tokens;
      changed = true;
    }

    const boundRefIds = new Set(
      workingTokens
        .filter(
          (b): b is Extract<InlineTokenBinding, { kind: "reference" }> => b.kind === "reference",
        )
        .map((b) => b.refId),
    );
    const newlyAdded = chips.filter(
      (chip) => !knownInlineRefIdsRef.current.has(chip.id) && !boundRefIds.has(chip.id),
    );
    knownInlineRefIdsRef.current = validIds;

    if (newlyAdded.length > 0) {
      const pendingRange = pendingReferenceInsertRef.current;
      pendingReferenceInsertRef.current = null;
      const insertRange = resolveInsertionRange(pendingRange ?? undefined);
      const specs = newlyAdded.map((chip) => ({
        kind: "reference" as const,
        id: `ref:${chip.id}`,
        refId: chip.id,
        token: buildInlinePillToken(chip.label),
        label: chip.label,
        testId: chip.testId,
      }));
      const inserted = insertInlineTokens(
        workingText,
        insertRange.start,
        insertRange.end,
        workingMentions,
        workingTokens,
        specs,
      );
      workingText = inserted.text;
      workingMentions = inserted.mentions;
      workingTokens = inserted.tokens;
      pendingCaret.current = { start: inserted.caret, end: inserted.caret };
      lastCaretRef.current = { start: inserted.caret, end: inserted.caret };
      changed = true;
    }

    if (changed) {
      commitComposition(
        { text: workingText, bindings: workingMentions, attachments: workingTokens },
        true,
      );
    }
  }, [inlineContextChips]);

  function handleRemoveInlineAttachment(attachment: PendingAttachment) {
    markEdited();
    const cur = compositionRef.current;
    if (cur.attachments.some((b) => b.kind === "attachment" && b.attachmentId === attachment.id)) {
      const removed = removeInlineAttachmentById(
        cur.text,
        cur.bindings,
        cur.attachments,
        attachment.id,
      );
      if (removed.caret !== null) {
        pendingCaret.current = { start: removed.caret, end: removed.caret };
      }
      commitComposition({
        text: removed.text,
        bindings: removed.mentions,
        attachments: removed.attachments,
      });
    }
    onRemoveAttachment(attachment);
  }

  function handleRemoveInlineToken(binding: InlineTokenBinding) {
    markEdited();
    const cur = compositionRef.current;
    const removed = removeInlineToken(
      cur.text,
      cur.bindings,
      cur.attachments,
      (t) => t.id === binding.id && t.start === binding.start,
    );
    if (removed.caret !== null) {
      pendingCaret.current = { start: removed.caret, end: removed.caret };
    }
    commitComposition({
      text: removed.text,
      bindings: removed.mentions,
      attachments: removed.tokens,
    });
    if (binding.kind === "skill") {
      removeSkill(binding.skill.id);
    } else if (binding.kind === "command") {
      removeLoomCommand(binding.command.id);
    } else if (binding.kind === "reference") {
      inlineContextChips?.find((c) => c.id === binding.refId)?.onRemove?.();
    } else if (binding.kind === "attachment") {
      const target = pendingAttachments.find((att) => att.id === binding.attachmentId);
      if (target) onRemoveAttachment(target);
    }
  }

  function pickAttachments(
    files: FileList | readonly File[] | null,
    explicitRange?: { start: number; end: number },
  ) {
    if (!files?.length) return;
    const range = resolveInsertionRange(explicitRange);
    pendingInlineInsertRef.current = {
      start: range.start,
      end: range.end,
      prevIds: new Set(pendingAttachments.map((att) => att.id)),
    };
    if (onAttachmentPick(files)) {
      markEdited();
    } else {
      pendingInlineInsertRef.current = null;
    }
  }

  function openFilePicker() {
    if (disabled) return;
    const insertRange = resolveInsertionRange();
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = ATTACHMENT_ACCEPT;
    input.addEventListener(
      "change",
      () => {
        pickAttachments(input.files, insertRange);
      },
      { once: true },
    );
    input.click();
  }

  function updateDraft(
    nativeValue: string,
    nativeCaret = nativeValue.length,
    nativeEnd = nativeCaret,
    composing = false,
  ) {
    markEdited();
    const current = compositionRef.current;
    let workingValue = nativeValue;
    let workingCaret = nativeCaret;
    let workingEnd = nativeEnd;
    let nextAttachments = current.attachments;

    if (current.attachments.length > 0) {
      if (composing) {
        // Non-destructively shift tokens live during Chinese IME so images/chips never vanish or desync.
        nextAttachments = shiftInlineTokensDuringComposition(
          current.text,
          nativeValue,
          current.attachments,
          editSelections.current[0]?.end,
        );
      } else {
        const tokenEdit = resolveInlineTokenEdit(
          current.text,
          nativeValue,
          current.attachments,
          editSelections.current[0]?.end,
        );
        workingValue = tokenEdit.text;
        nextAttachments = tokenEdit.tokens;
        if (tokenEdit.caret !== null) {
          workingCaret = tokenEdit.caret;
          workingEnd = tokenEdit.caret;
          pendingCaret.current = { start: tokenEdit.caret, end: tokenEdit.caret };
        }
        for (const removed of tokenEdit.removed) {
          if (removed.kind === "attachment") {
            const target = pendingAttachments.find((att) => att.id === removed.attachmentId);
            if (target) onRemoveAttachment(target);
          } else if (removed.kind === "skill") {
            removeSkill(removed.skill.id);
          } else if (removed.kind === "command") {
            removeLoomCommand(removed.command.id);
          } else if (removed.kind === "reference") {
            inlineContextChips?.find((c) => c.id === removed.refId)?.onRemove?.();
          }
        }
      }
    }

    const hints = {
      before: editSelections.current,
      after: { start: workingCaret, end: workingEnd },
    };
    const edit = composing
      ? {
          text: workingValue,
          bindings: updateComposerMentionBindings(
            current.text,
            workingValue,
            current.bindings,
            hints,
          ),
          caret: null,
        }
      : resolveComposerMentionEdit(current.text, workingValue, current.bindings, hints);
    const value = edit.text;
    const caret = edit.caret ?? workingCaret;
    const end = edit.caret ?? workingEnd;
    if (edit.caret !== null) pendingCaret.current = { start: caret, end };
    // If mention atomic edit further modified text, keep inline token offsets synced.
    if (value !== workingValue && nextAttachments.length > 0) {
      nextAttachments = resolveInlineTokenEdit(workingValue, value, nextAttachments).tokens;
    }
    commitComposition({ text: value, bindings: edit.bindings, attachments: nextAttachments });
    updatePickers(value, caret, end, edit.bindings, nextAttachments);
  }

  async function send(imageHandling?: "file") {
    if (!canSend || sending || disabled) return;
    setLargePaste(null);
    const revision = editRevision.current;
    // Recovery rebuilds the draft from text alone, so only a plain-text send —
    // no reply target, no attachments, no skill, no open page — can share its
    // nonce with a retry. Anything else keeps the words without a nonce.
    const nonceRecoverable =
      !replyTarget &&
      pendingAttachments.length === 0 &&
      selectedSkills.length === 0 &&
      selectedLoomCommands.length === 0 &&
      openPageId === null;
    const clientNonce =
      retryNonce.current ??
      // A chat reopened before its unsettled send failed has not edited since
      // mount, so the nonce stored beside the saved draft is still this draft's.
      (revision === 0 && nonceRecoverable ? readComposerRetryNonce(draftKey) : null) ??
      newClientId();
    retryNonce.current = null;
    const submitted = compositionRef.current;
    const submittedSkills = [...selectedSkills];
    const submittedCommands = [...selectedLoomCommands];
    const serialized = serializeDraftWithInlineAttachments(
      submitted.text,
      submitted.bindings,
      submitted.attachments,
    );
    const orderedSkills: AgentSkillCatalogEntry[] = [
      ...leadingSkills,
      ...submitted.attachments
        .filter((b): b is Extract<InlineTokenBinding, { kind: "skill" }> => b.kind === "skill")
        .map((b) => b.skill),
    ];
    const orderedCommands: ComposerLoomCommand[] = [
      ...leadingCommands,
      ...submitted.attachments
        .filter((b): b is Extract<InlineTokenBinding, { kind: "command" }> => b.kind === "command")
        .map((b) => b.command),
    ];
    const skillsForPrompt = orderedSkills.length > 0 ? orderedSkills : submittedSkills;
    const rawCommandsForPrompt = orderedCommands.length > 0 ? orderedCommands : submittedCommands;
    const seenCmdIds = new Set<string>();
    const commandsForPrompt = rawCommandsForPrompt.filter((cmd) => {
      if (seenCmdIds.has(cmd.id)) return false;
      seenCmdIds.add(cmd.id);
      return true;
    });
    const baseText =
      skillsForPrompt.length > 1
        ? serializeComposerSkillsPrompt(serialized.text, skillsForPrompt)
        : serializeComposerPrompt(serialized.text, skillsForPrompt[0] ?? null);
    const text = commandsForPrompt.reduceRight(
      (acc, cmd) => (cmd.buildPrompt ? cmd.buildPrompt(acc) : acc),
      baseText,
    );
    const mentions = composerMentionsForPrompt(
      serialized.text,
      skillsForPrompt[0] ?? null,
      serialized.bindings,
    );
    const submission = beginComposerDraftSubmission(draftKey, serialized.text);
    commitComposition({ text: "", bindings: [], attachments: [] }, false);
    lastCaretRef.current = { start: 0, end: 0 };
    setMentionQuery(null);
    setMentionHighlightKey(null);
    clearSlashQuery();
    setSelectedSkills([]);
    setSelectedLoomCommands([]);
    try {
      const accepted =
        (await (imageHandling
          ? onSend(text, mentions, clientNonce, imageHandling)
          : onSend(text, mentions, clientNonce))) !== false;
      settleComposerDraftSubmission(draftKey, submission, accepted);
      if (accepted) {
        return;
      }
    } catch {
      settleComposerDraftSubmission(draftKey, submission, false);
      // A rejected callback leaves acceptance unknown; do not restore a possible
      // send. The saved draft still holds the words; only a recoverable plain
      // text send keeps its nonce with them, so the retry is not mistaken for
      // a reply-linked or otherwise different message.
      if (nonceRecoverable) keepComposerRetryNonce(draftKey, submission, clientNonce);
      return;
    }
    // A dictation queued behind this send, and no other edit since, joins the failed
    // words instead of going out alone; the send's error stays.
    if (queuedDictation.current === revision + 1 && editRevision.current === revision + 1) {
      queuedDictation.current = null;
      setDictationSendDue(null);
      retryNonce.current = null;
      const queued = compositionRef.current;
      const words = queued.text;
      const restored = {
        text: `${submitted.text} ${words}`,
        bindings: submitted.bindings,
        attachments: submitted.attachments,
      };
      if (mountedRef.current && draftKeyRef.current === draftKey) {
        commitComposition(restored);
        setSelectedSkills(submittedSkills);
        setSelectedLoomCommands(submittedCommands);
        return;
      }
      // Once the chat was left, a composer reopened for it owns the saved draft; only a draft
      // still holding just these words, mentions included, is this send's to restore, and the
      // reopened field follows it. The same spelling bound to a mention there is a newer edit.
      if (
        readComposerDraft(draftKey) === words &&
        JSON.stringify(readComposerDraftBindings(draftKey)) === JSON.stringify(queued.bindings)
      )
        replaceComposerDraft(draftKey, restored.text, restored.bindings);
      return;
    }
    // Restore only an untouched draft, retaining its nonce for an unchanged retry.
    // This composer still carries the reply and attachments the send carried, so
    // the in-memory nonce is safe here; the stored one is only for plain text.
    if (editRevision.current !== revision) return;
    retryNonce.current = clientNonce;
    if (nonceRecoverable) keepComposerRetryNonce(draftKey, submission, clientNonce);
    commitComposition(submitted, false);
    setSelectedSkills(submittedSkills);
    setSelectedLoomCommands(submittedCommands);
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    const clipboardData = event.clipboardData;
    if (disabled || !clipboardData) return;
    const text = clipboardData.getData("text/plain");
    const files = isFilePaste(clipboardData);
    if (!files && text.length <= LARGE_PASTE_THRESHOLD) return;
    event.preventDefault();
    const field = textareaRef.current;
    const range = resolveInsertionRange();
    const start = range.start;
    const end = range.end;
    if (text) {
      const before = compositionRef.current;
      if (field) rememberSelection(field);
      const caret = start + text.length;
      updateDraft(`${before.text.slice(0, start)}${text}${before.text.slice(end)}`, caret);
      pendingCaret.current = { start: caret, end: caret };
      if (!files) setLargePaste({ text, before, start, end });
      if (files) pickAttachments(clipboardData.files, { start: caret, end: caret });
      return;
    }
    if (files) pickAttachments(clipboardData.files, { start, end });
  }

  function attachLargePaste() {
    if (!largePaste || disabled) return;
    const file = new File([largePaste.text], "pasted-text.txt", { type: "text/plain" });
    // Rejection leaves the pasted text available and the normal attachment notice visible.
    if (!onAttachmentPick([file])) return;
    markEdited();
    commitComposition(largePaste.before);
    updatePickers(
      largePaste.before.text,
      largePaste.start,
      largePaste.end,
      largePaste.before.bindings,
    );
    pendingCaret.current = { start: largePaste.start, end: largePaste.end };
  }

  function openSkillPicker() {
    onSlashOpen?.();
    const current = compositionRef.current;
    // If slash picker is already open, just keep it open and focus the input (never wipe active skill).
    if (showSlashPicker && slashQuery) {
      pendingCaret.current = { start: slashQuery.end, end: slashQuery.end };
      requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
      return;
    }

    const range = resolveInsertionRange();
    const caret = range.end;

    // If a slash already sits immediately before the caret, reuse it cleanly.
    if (caret > 0 && current.text[caret - 1] === "/") {
      pendingCaret.current = { start: caret, end: caret };
      updateSlashQuery(current.text, caret, caret, current.bindings, current.attachments, true);
      requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
      return;
    }

    const needsLeadingSpace =
      caret > 0 &&
      current.text[caret - 1] !== INLINE_TOKEN_SENTINEL &&
      !/\s/.test(current.text[caret - 1]!);
    const inserted = needsLeadingSpace ? " /" : "/";
    const nextText = `${current.text.slice(0, caret)}${inserted}${current.text.slice(caret)}`;
    const nextCaret = caret + inserted.length;
    const delta = inserted.length;
    const shiftedBindings = current.bindings.map((binding) =>
      binding.start >= caret
        ? { ...binding, start: binding.start + delta, end: binding.end + delta }
        : binding,
    );
    const shiftedTokens = current.attachments.map((tok) =>
      tok.start >= caret ? { ...tok, start: tok.start + delta, end: tok.end + delta } : tok,
    );
    autoInsertedSlashRef.current = { start: caret, end: nextCaret };
    commitComposition({
      text: nextText,
      bindings: shiftedBindings,
      attachments: shiftedTokens,
    });
    pendingCaret.current = { start: nextCaret, end: nextCaret };
    updateSlashQuery(nextText, nextCaret, nextCaret, shiftedBindings, shiftedTokens, true);
    requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
  }

  const showComposerPlaceholder = draft.length === 0;

  const replyName = replyTarget ? (replyTargetName ?? previewMessageText(replyTarget)) : "";
  // A new object restarts the wait; null cancels it.
  const [pendingAnnounce, setPendingAnnounce] = useState<object | null>(null);
  useTimeout(
    () => {
      replyAnnouncementKind.current = "reply";
      setReplyAnnouncement(t`Replying to ${replyName}`);
    },
    pendingAnnounce ? 50 : null,
    pendingAnnounce,
  );

  // Arming or retargeting a reply unmounts the control that started it, so
  // focus would drop to <body>; announce on start and when the target changes.
  // A same-id rerender (e.g. the display name resolving after arming) must not
  // cancel the pending announcement.
  useEffect(() => {
    const prev = prevReplyTarget.current;
    prevReplyTarget.current = replyTarget ?? null;
    if (!replyTarget) {
      // Cancel (or send) within the delay must not let a stale "Replying to"
      // overwrite the cancel announcement — kill the pending timer.
      setPendingAnnounce(null);
      // A send disarms the reply without touching the region — drop the stale
      // "Replying to" so it cannot linger or re-announce. An explicit cancel
      // sets "Reply cancelled" in the same event, so only clear "reply" text.
      if (replyAnnouncementKind.current === "reply") {
        replyAnnouncementKind.current = null;
        setReplyAnnouncement("");
      }
      return;
    }
    if (!prev || prev.id !== replyTarget.id) {
      textareaRef.current?.focus();
      // Clear-then-set so a switch between same-author targets re-announces —
      // identical live-region text would otherwise be a no-op.
      setReplyAnnouncement("");
      replyAnnouncementKind.current = null;
      setPendingAnnounce({});
    }
  }, [replyTarget, replyName, t]);

  const hasTopTray = Boolean(focusedProject) || (contextChips?.length ?? 0) > 0;

  return (
    <fieldset
      ref={setFieldset}
      aria-label={t`Message composer`}
      className={`relative z-30 m-0 min-w-0 border-0 ${
        docked
          ? "p-0"
          : embedded
            ? "px-3 pb-3 pt-1.5"
            : `pb-4 pt-0 md:pb-6 ${TRANSCRIPT_CONTENT_PADDING}`
      } [&>*]:pointer-events-auto ${fileDragActive ? "pointer-events-auto" : "pointer-events-none"}`}
    >
      {fileDropOverlay}
      <div role="status" data-testid="composer-announcement" className="sr-only">
        {replyAnnouncement}
      </div>
      <ComposerError
        sendError={sendError}
        imageConfirmation={imageConfirmation}
        onSendAsFile={imageConfirmation && !sending ? () => void send("file") : undefined}
        runError={runError}
        runErrorId={runErrorId}
        onRunErrorPresented={onRunErrorPresented}
        onOpenModels={onOpenModels}
        onOpenConnections={onOpenConnections}
        onOpenBilling={onOpenBilling}
        onDismissError={onDismissError}
        onRetryRun={onRetryRun}
        textareaRef={textareaRef}
      />
      {replyTarget ? (
        <ComposerReplyPreview
          author={replyName}
          text={previewMessageText(replyTarget)}
          quote={replyQuote}
          attachment={replyAttachment(replyTarget.blocks)}
          target={artifactTarget}
          onDismiss={() => {
            replyAnnouncementKind.current = "cancelled";
            setPendingAnnounce(null);
            onClearReply?.();
            setReplyAnnouncement(t`Reply cancelled`);
            textareaRef.current?.focus();
          }}
        />
      ) : null}
      {attachmentNotice ? (
        <div className="mb-3 rounded-[14px] border border-warning/40 bg-warning/10 px-4 py-2 text-body-sm text-warning">
          {attachmentNotice}
        </div>
      ) : null}
      <span className="sr-only" role="status">
        {largePaste ? t`Large text pasted inline` : ""}
      </span>
      {largePaste ? (
        <fieldset className="mb-2 flex items-center gap-1" aria-label={t`Large paste`}>
          <Button variant="ghost" size="sm" disabled={disabled} onClick={attachLargePaste}>
            {t`Attach as file`}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setLargePaste(null);
              textareaRef.current?.focus();
            }}
          >
            {t`Keep inline`}
          </Button>
        </fieldset>
      ) : null}
      <div className="relative">
        {mentionPickerOpen || showSlashPicker ? (
          <div
            data-testid="composer-trigger-popover"
            className={`pointer-events-none absolute inset-x-0 bottom-full z-40 flex flex-col items-start [&>*]:pointer-events-auto ${docked ? "px-3" : ""}`}
          >
            {mentionPickerOpen ? (
              <MentionPicker
                listboxId={mentionListboxId}
                options={mentionOptions}
                categories={mentionCategories}
                category={mentionCategory}
                onCategoryChange={setMentionCategory}
                activeIndex={activeMentionIndex}
                onPick={insertMention}
                onHighlight={(mention) => setMentionHighlightKey(mentionChipKey(mention))}
              />
            ) : null}
            {showSlashPicker ? (
              <SlashPicker
                listboxId={slashListboxId}
                activeIndex={activeSlashIndex}
                onHighlight={setSlashHighlightKey}
                createCommands={slashCreateCommands}
                ecosystemCommands={slashEcosystemCommands}
                skills={slashSkillOptions}
                actions={slashActionOptions}
                hasBothGroups={slashHasBothGroups}
                categories={slashCategories}
                category={slashCategory}
                onCategoryChange={setSlashCategory}
                onLoomCommand={insertLoomCommand}
                onSkill={insertSkill}
                onAction={runSlashAction}
              />
            ) : null}
          </div>
        ) : null}
        {hasTopTray ? (
          <div
            data-testid="composer-top-strip"
            className="mb-2 flex flex-wrap items-center gap-1.5 px-1"
          >
            {focusedProject ? (
              <ComposerChip
                data-testid="focused-project-chip"
                variant="focus"
                prefix={t`Focused project`}
                icon={
                  <Layers
                    size={14}
                    strokeWidth={1.6}
                    className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
                    aria-hidden="true"
                  />
                }
                label={focusedProject.title}
                removeLabel={t`Unfocus project`}
                onRemove={onDismissFocusedProject}
              />
            ) : null}
            {contextChips?.map((chip) => {
              const chipTestId =
                chip.testId ?? (chip.onRemove ? "detail-selection-chip" : "detail-scope-chip");
              const isCardFocus = chip.testId === "focused-card-chip";
              return (
                <ComposerChip
                  key={chip.id}
                  variant="focus"
                  data-testid={chipTestId}
                  prefix={isCardFocus ? t`Focused card` : undefined}
                  icon={
                    chip.previewUrl ? (
                      <FocusChipThumbnail src={chip.previewUrl} alt={chip.label} />
                    ) : chip.icon ? (
                      chip.icon
                    ) : isCardFocus ? (
                      <ImageIcon
                        size={14}
                        strokeWidth={1.6}
                        className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
                        aria-hidden="true"
                      />
                    ) : (
                      <Layers
                        size={14}
                        strokeWidth={1.6}
                        className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
                        aria-hidden="true"
                      />
                    )
                  }
                  label={chip.label}
                  removeLabel={chip.removeLabel}
                  onRemove={chip.onRemove}
                />
              );
            })}
          </div>
        ) : null}
        {queueSlot ? (
          <div data-testid="composer-queue-overlay" className="relative z-20">
            {queueSlot}
          </div>
        ) : null}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: Padding redirects to the keyboard-accessible textarea. */}
        <div
          ref={composerBarRef}
          data-testid="composer-bar"
          data-expanded={expanded}
          onMouseDown={(event) => {
            if (event.button !== 0 || disabled || talk.recording) return;
            // Only the layout surfaces redirect focus. The textarea handles caret placement.
            const target = event.target;
            if (
              target !== event.currentTarget &&
              target !== composerFieldRef.current &&
              target !== composerActionsRef.current
            )
              return;
            event.preventDefault();
            textareaRef.current?.focus({ preventScroll: true });
          }}
          className={`flex flex-col gap-2 rounded-[24px] border border-black/[0.08] transition-all focus-within:border-black/[0.16] [&_button:disabled]:pointer-events-auto dark:border-border dark:focus-within:border-input ${
            docked
              ? "bg-card px-4 pb-3 pt-[7px]"
              : embedded
                ? "bg-card px-3.5 pb-2.5 pt-[5px] shadow-none"
                : "bg-white/95 px-4 pb-3 pt-[7px] shadow-[0_14px_36px_rgba(20,21,24,0.08),0_1px_3px_rgba(20,21,24,0.04)] backdrop-blur-md dark:bg-card"
          }`}
        >
          <div
            ref={composerFieldRef}
            data-testid="composer-field"
            className="flex min-w-0 items-start"
          >
            <HoldToTalkStrip talk={talk} />
            <div className="relative min-w-0 flex-1" hidden={talk.recording !== null}>
              {hasLeadingChips ? (
                <div
                  data-testid="composer-leading-chips"
                  className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
                >
                  <div
                    ref={leadingScrollRef}
                    className={`flex flex-wrap items-center gap-1.5 ${
                      hasLeadingImages ? "min-h-[52px] pt-[6px] pb-[4px]" : "min-h-[26px] pt-[1px]"
                    }`}
                  >
                    {leadingSkills.map((skill, idx) => (
                      <ComposerChip
                        key={`${skill.id}:${idx}`}
                        data-testid="skill-chip"
                        variant="accent"
                        hidden={talk.recording !== null}
                        className={talk.recording !== null ? "hidden" : "pointer-events-auto"}
                        icon={
                          <Sparkles
                            size={14}
                            strokeWidth={1.6}
                            className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
                          />
                        }
                        label={skill.name}
                        removeLabel={t`Remove skill ${skill.name}`}
                        onRemove={() => removeSkill(skill.id)}
                      />
                    ))}
                    {leadingCommands.map((cmd, idx) => (
                      <ComposerChip
                        key={`${cmd.id}:${idx}`}
                        data-testid="loom-command-chip"
                        variant="accent"
                        hidden={talk.recording !== null}
                        className={talk.recording !== null ? "hidden" : "pointer-events-auto"}
                        icon={
                          <Zap
                            size={14}
                            strokeWidth={1.6}
                            className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
                          />
                        }
                        label={cmd.label}
                        removeLabel={t`Remove ${cmd.label}`}
                        onRemove={() => removeLoomCommand(cmd.id)}
                      />
                    ))}
                    {leadingInlineChips.map((chip) => (
                      <ComposerChip
                        key={chip.id}
                        data-testid={chip.testId ?? "staged-reference-chip"}
                        variant={chip.variant ?? "default"}
                        hidden={talk.recording !== null}
                        className={talk.recording !== null ? "hidden" : "pointer-events-auto"}
                        icon={
                          chip.icon ?? (
                            <Layers
                              size={14}
                              strokeWidth={1.6}
                              className="shrink-0 text-[#5B5E66] dark:text-muted-foreground"
                              aria-hidden="true"
                            />
                          )
                        }
                        label={chip.label}
                        removeLabel={chip.removeLabel}
                        onRemove={chip.onRemove}
                      />
                    ))}
                    {unanchoredAttachments.map((attachment, idx) => (
                      <InlineAttachmentLeadingChip
                        key={attachment.id}
                        attachment={attachment}
                        label={unanchoredAttachmentLabels[idx] ?? attachment.file.name}
                        hidden={talk.recording !== null}
                        className="pointer-events-auto"
                        onRemove={handleRemoveInlineAttachment}
                      />
                    ))}
                  </div>
                </div>
              ) : null}
              <RichInlineEditor
                editorRef={textareaRef}
                value={draft}
                mentionBindings={mentionBindings}
                mentionTargets={mentionTargets ?? []}
                inlineTokens={attachmentBindings}
                pendingAttachments={pendingAttachments}
                disabled={disabled}
                placeholder={
                  showComposerPlaceholder
                    ? placeholderOverride
                      ? placeholderOverride
                      : selectedLoomCommand?.placeholder
                        ? selectedLoomCommand.placeholder
                        : queueOnRunning && running
                          ? t`Task running — type and press Enter to queue…`
                          : activeName
                            ? t`Message ${activeName}`
                            : t`Message…`
                    : undefined
                }
                ariaLabel={activeName ? t`Message ${activeName}` : t`Message`}
                ariaExpanded={mentionPickerOpen || showSlashPicker}
                ariaControls={
                  mentionPickerOpen
                    ? mentionListboxId
                    : showSlashPicker
                      ? slashListboxId
                      : undefined
                }
                ariaActiveDescendant={activeOptionId}
                style={{
                  ...(leadingLayout.minHeightPx > 0 || hasLeadingImages
                    ? {
                        minHeight: `${Math.max(
                          leadingLayout.minHeightPx,
                          hasLeadingImages ? 52 : 0,
                        )}px`,
                      }
                    : {}),
                  ...(leadingLayout.topPx > 0
                    ? { paddingTop: `${leadingLayout.topPx + 7}px` }
                    : hasLeadingImages && leadingLayout.indentPx > 0
                      ? { paddingTop: "15px" }
                      : {}),
                  ...(leadingLayout.indentPx > 0
                    ? { textIndent: `${leadingLayout.indentPx}px` }
                    : {}),
                }}
                className={`${composerRichTextClass} ${disabled ? "opacity-40" : ""}`}
                onScroll={onTextareaScroll}
                onCompositionEnd={(field) => {
                  const cur = compositionRef.current;
                  if (cur.attachments.length > 0) {
                    const reconciled = reconcileInlineTokens(field.value, cur.attachments);
                    const same =
                      reconciled.tokens.length === cur.attachments.length &&
                      reconciled.tokens.every(
                        (tok, idx) =>
                          tok.start === cur.attachments[idx]?.start &&
                          tok.end === cur.attachments[idx]?.end,
                      );
                    if (!same || field.value !== cur.text) {
                      for (const removed of reconciled.removed) {
                        if (removed.kind === "attachment") {
                          const target = pendingAttachments.find(
                            (att) => att.id === removed.attachmentId,
                          );
                          if (target) onRemoveAttachment(target);
                        } else if (removed.kind === "skill") {
                          removeSkill(removed.skill.id);
                        } else if (removed.kind === "command") {
                          removeLoomCommand(removed.command.id);
                        } else if (removed.kind === "reference") {
                          inlineContextChips?.find((c) => c.id === removed.refId)?.onRemove?.();
                        }
                      }
                      commitComposition({
                        text: field.value,
                        bindings: cur.bindings,
                        attachments: reconciled.tokens,
                      });
                    }
                  }
                }}
                onFocus={() => {
                  const field = textareaRef.current;
                  if (field) {
                    lastCaretRef.current = {
                      start: field.selectionStart,
                      end: field.selectionEnd,
                    };
                  }
                }}
                onBlur={() => {
                  const field = textareaRef.current;
                  if (field) {
                    lastCaretRef.current = {
                      start: field.selectionStart,
                      end: field.selectionEnd,
                    };
                  }
                }}
                onChange={(nextVal, selStart, selEnd, isComposing) => {
                  pendingReferenceInsertRef.current = null;
                  completedSelection.current = null;
                  lastCaretRef.current = { start: selStart, end: selEnd };
                  updateDraft(nextVal, selStart, selEnd, isComposing);
                }}
                onBeforeInput={(field) => {
                  rememberSelection(field);
                }}
                onSelectionChange={(field) => {
                  pendingReferenceInsertRef.current = null;
                  if (pendingCaret.current !== null) return;
                  rememberSelection(field);
                  if (
                    completedSelection.current === field.selectionStart &&
                    field.selectionStart === field.selectionEnd
                  )
                    return;
                  completedSelection.current = null;
                  setMentionQuery(
                    findSafeComposerMentionQuery(
                      field.value,
                      field.selectionStart,
                      field.selectionEnd,
                      knownMentions,
                      mentionBindings,
                      compositionRef.current.attachments,
                    )?.query ?? null,
                  );
                  updateSlashQuery(
                    field.value,
                    field.selectionStart,
                    field.selectionEnd,
                    mentionBindings,
                  );
                }}
                onPaste={handlePaste}
                onRemoveAttachment={handleRemoveInlineAttachment}
                onRemoveToken={handleRemoveInlineToken}
                onKeyDown={(event) => {
                  const field = textareaRef.current;
                  if (field) rememberSelection(field);
                  const selStart = field?.selectionStart ?? 0;
                  const selEnd = field?.selectionEnd ?? 0;
                  if (
                    event.key === "Backspace" &&
                    selStart === 0 &&
                    selEnd === 0 &&
                    (draft.length === 0 || hasLeadingChips)
                  ) {
                    if (unanchoredAttachments.length > 0) {
                      const lastAtt = unanchoredAttachments[unanchoredAttachments.length - 1];
                      if (lastAtt) {
                        event.preventDefault();
                        handleRemoveInlineAttachment(lastAtt);
                        return;
                      }
                    }
                    const lastInline = [...leadingInlineChips].reverse().find((c) => c.onRemove);
                    if (lastInline?.onRemove) {
                      event.preventDefault();
                      lastInline.onRemove();
                      return;
                    }
                    if (leadingCommands.length > 0) {
                      const lastCmd = leadingCommands[leadingCommands.length - 1];
                      if (lastCmd) {
                        event.preventDefault();
                        removeLoomCommand(lastCmd.id);
                        return;
                      }
                    }
                    if (leadingSkills.length > 0) {
                      const lastSkill = leadingSkills[leadingSkills.length - 1];
                      if (lastSkill) {
                        event.preventDefault();
                        removeSkill(lastSkill.id);
                        return;
                      }
                    }
                    if (draft.length === 0) {
                      const lastFocus = contextChips
                        ? [...contextChips].reverse().find((c) => c.onRemove)
                        : undefined;
                      if (lastFocus?.onRemove) {
                        event.preventDefault();
                        lastFocus.onRemove();
                        return;
                      }
                    }
                  }
                  const action = resolveMentionPickerKey({
                    key: event.key,
                    shiftKey: event.shiftKey,
                    ctrlKey: event.ctrlKey,
                    metaKey: event.metaKey,
                    altKey: event.altKey,
                    enterToSend,
                    isComposing: event.nativeEvent.isComposing || event.keyCode === 229,
                    optionCount: mentionPickerOpen ? mentionOptions.length : slashOptionKeys.length,
                    highlightedIndex: mentionPickerOpen ? activeMentionIndex : activeSlashIndex,
                  });
                  // An open slash menu only sends once closed, so Ctrl/Cmd+Enter picks the row too.
                  if (showSlashPicker && action.type !== "none") {
                    event.preventDefault();
                    if (action.type === "complete" || action.type === "send")
                      pickSlashOption(activeSlashIndex);
                    else if (action.type === "move")
                      setSlashHighlightKey(slashOptionKeys[action.index] ?? null);
                    else {
                      completedSelection.current = selStart;
                      clearSlashQuery();
                      // If `+ → 使用技能` auto-inserted `/`, clean up that temporary `/` on Escape.
                      const autoSlash = autoInsertedSlashRef.current;
                      autoInsertedSlashRef.current = null;
                      if (autoSlash) {
                        const cur = compositionRef.current;
                        const slice = cur.text.slice(autoSlash.start, autoSlash.end);
                        if (slice === "/" || slice === " /") {
                          const nextText = `${cur.text.slice(0, autoSlash.start)}${cur.text.slice(autoSlash.end)}`;
                          const delta = autoSlash.end - autoSlash.start;
                          const nextBindings = cur.bindings.map((b) =>
                            b.start >= autoSlash.end
                              ? { ...b, start: b.start - delta, end: b.end - delta }
                              : b,
                          );
                          const nextTokens = cur.attachments.map((t) =>
                            t.start >= autoSlash.end
                              ? { ...t, start: t.start - delta, end: t.end - delta }
                              : t,
                          );
                          commitComposition({
                            text: nextText,
                            bindings: nextBindings,
                            attachments: nextTokens,
                          });
                          pendingCaret.current = { start: autoSlash.start, end: autoSlash.start };
                        }
                      }
                    }
                    return;
                  }
                  if (action.type === "complete") {
                    const mention = mentionOptions[action.index];
                    if (!mention) return;
                    event.preventDefault();
                    insertMention(mention);
                    return;
                  }
                  if (action.type === "move") {
                    event.preventDefault();
                    setMentionHighlightKey(mentionChipKey(mentionOptions[action.index]!));
                    return;
                  }
                  if (action.type === "dismiss") {
                    event.preventDefault();
                    completedSelection.current = selStart;
                    setMentionQuery(null);
                    setMentionHighlightKey(null);
                    return;
                  }
                  if (action.type === "send") {
                    event.preventDefault();
                    void send();
                    return;
                  }
                  if (
                    event.key !== "Escape" ||
                    event.repeat ||
                    event.nativeEvent.isComposing ||
                    event.keyCode === 229 ||
                    event.shiftKey ||
                    event.ctrlKey ||
                    event.metaKey ||
                    event.altKey
                  )
                    return;
                  if (running && !sending && !talk.recording?.locked) {
                    event.preventDefault();
                    void onStop();
                  }
                }}
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <Popover open={plusMenuOpen} onOpenChange={setPlusMenuOpen}>
                <PopoverTrigger
                  render={
                    <Button
                      ref={attachButtonRef}
                      variant="ghost"
                      size="icon"
                      aria-label={t`More input options`}
                      data-testid="composer-plus-trigger"
                      disabled={disabled}
                      onPointerDown={() => {
                        const field = textareaRef.current;
                        if (field && document.activeElement === field) {
                          lastCaretRef.current = {
                            start: field.selectionStart,
                            end: field.selectionEnd,
                          };
                        }
                      }}
                      className="size-8 shrink-0 rounded-full border-0 bg-[#F5F5F7] text-[#141518] transition-colors hover:bg-[#EFEFF2] dark:bg-muted dark:text-foreground dark:hover:bg-accent"
                    />
                  }
                >
                  <Plus
                    size={16}
                    className={`transition-transform duration-150 ${plusMenuOpen ? "rotate-45" : ""}`}
                  />
                </PopoverTrigger>
                {plusMenuOpen ? (
                  <PopoverContent
                    side="top"
                    align="start"
                    sideOffset={10}
                    className="w-52 gap-0 rounded-2xl border border-white/80 bg-popover/95 p-1.5 shadow-[0_14px_36px_rgba(20,21,24,0.10)] backdrop-blur-md data-closed:animate-none dark:border-border"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        openFilePicker();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-body-sm text-foreground transition-colors hover:bg-muted"
                    >
                      <FileText className="size-4 shrink-0 text-muted-foreground" />
                      <span>{t`Attach file`}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        openSkillPicker();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-body-sm text-foreground transition-colors hover:bg-muted"
                    >
                      <Puzzle className="size-4 shrink-0 text-muted-foreground" />
                      <span>{t`Use skill`}</span>
                    </button>
                    {onPickDesignSystem ? (
                      <button
                        type="button"
                        onClick={() => {
                          pendingReferenceInsertRef.current = resolveInsertionRange();
                          setPlusMenuOpen(false);
                          onPickDesignSystem();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-body-sm text-foreground transition-colors hover:bg-muted"
                      >
                        <Palette className="size-4 shrink-0 text-muted-foreground" />
                        <span>{t`Choose design system`}</span>
                      </button>
                    ) : null}
                    {onImportFigma ? (
                      <button
                        type="button"
                        onClick={() => {
                          setPlusMenuOpen(false);
                          onImportFigma();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-body-sm text-foreground transition-colors hover:bg-muted"
                      >
                        <Layers className="size-4 shrink-0 text-muted-foreground" />
                        <span>{t`Import Figma`}</span>
                      </button>
                    ) : null}
                    {onTeachTask ? (
                      <button
                        type="button"
                        onClick={() => {
                          setPlusMenuOpen(false);
                          onTeachTask();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-body-sm text-foreground transition-colors hover:bg-muted"
                      >
                        <CircleDot className="size-4 shrink-0 text-destructive" />
                        <span>{t`Teach a task`}</span>
                      </button>
                    ) : null}
                  </PopoverContent>
                ) : null}
              </Popover>
              {!docked && !embedded && !talk.recording && !running && draft.length === 0 ? (
                <span className="hidden truncate text-label text-muted-foreground/80 md:inline">
                  {t`Type @ to mention or / for commands`}
                </span>
              ) : null}
            </div>
            <ComposerActions
              actionsRef={composerActionsRef}
              expanded={true}
              talk={talk}
              running={running}
              canQueueSend={Boolean(queueOnRunning && running && canSend && !sending && !disabled)}
              showTalk={Boolean(phoneCallsEnabled) && plainDraftWithoutTokens.trim().length === 0}
              talkDisabled={disabled || onCall}
              sendDisabled={sending || !canSend || disabled}
              stopDisabled={sending}
              sendColors={sendColors}
              modelPicker={modelPicker}
              onSend={() => void send()}
              onStop={() => void onStop()}
            />
          </div>
        </div>
      </div>
    </fieldset>
  );
});

const noDockState = { node: null, page: null };
const noDock = { subscribe: () => () => {}, get: () => noDockState };

/**
 * The chat's composer, floated over the open page while one is open. It stays one mount: its
 * element moves between the chat and the page, so a draft's chips, focus and dictation carry over.
 */
export function Composer(props: Omit<ComponentProps<typeof ComposerBody>, "docked">) {
  const dock = usePageSession()?.dock ?? noDock;
  const { node: dockNode } = useSyncExternalStore(dock.subscribe, dock.get);
  const [host] = useState(() => {
    const element = document.createElement("div");
    element.style.display = "contents";
    return element;
  });
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const target = dockNode ?? slot.current;
    if (!target || host.parentNode === target) return;
    const focused = host.contains(document.activeElement) ? document.activeElement : null;
    target.append(host);
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }, [dockNode, host]);
  useEffect(() => () => host.remove(), [host]);
  return (
    <>
      <div ref={slot} className="contents" />
      {createPortal(<ComposerBody {...props} docked={dockNode !== null} />, host)}
    </>
  );
}
