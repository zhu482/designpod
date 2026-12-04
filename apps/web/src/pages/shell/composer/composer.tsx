import { useLingui } from "@lingui/react/macro";
import { onLoomCanvasEvent } from "@loom/canvas-workbench";
import { useTimeout } from "@opendesignbot/chat-ui/hooks";
import type { AgentSkillCatalogEntry, ThreadMessage } from "@opendesignbot/contracts";
import type { ComposerMention, ComposerMentionRange, SlashActionId } from "@opendesignbot/core";
import {
  composerMentionQuery,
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
  Check,
  CircleDot,
  FileText,
  Layers,
  MessageCircleQuestion,
  Palette,
  Plus,
  Puzzle,
  Sparkles,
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
import { ComposerChip, ComposerMentionHighlights } from "./composer-mentions";
import {
  ComposerActions,
  MentionPicker,
  PendingAttachmentChips,
  SlashPicker,
} from "./composer-parts";
import { HoldToTalkStrip, useHoldToTalk } from "./hold-to-talk";
import type { ComposerLoomCommand } from "./loom-composer-ecosystem";
import { useComposerFileDrop } from "./use-composer-file-drop";
import { useComposerLayout } from "./use-composer-layout";
import { useComposerTriggers } from "./use-composer-triggers";

export const LARGE_PASTE_THRESHOLD = 4_000;

const ATTACHMENT_ACCEPT = attachmentPickerAccept(navigator.userAgent);
const COMPOSER_TEXT = "rk-scroll whitespace-pre-wrap break-words px-0.5 py-0.5 text-body-lg";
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
  sideQuestionMode = false,
  onToggleSideQuestion,
  onClearSideQuestion,
  placeholderOverride,
  contextChips,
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
  sideQuestionMode?: boolean;
  onToggleSideQuestion?: () => void;
  onClearSideQuestion?: () => void;
  placeholderOverride?: string;
  contextChips?: ReadonlyArray<{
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
  const [composition, setComposition] = useState(() => ({
    text: readComposerDraft(draftKey),
    bindings: readComposerDraftBindings(draftKey),
  }));
  const [imeComposing, setImeComposing] = useState(false);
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
  const compositionRef = useRef(composition);
  compositionRef.current = composition;
  const selectedMentions = useMemo(
    () => composerSelectedMentions(mentionBindings),
    [mentionBindings],
  );
  const editSelections = useRef<ComposerMentionRange[]>([]);
  function rememberSelection(field: HTMLTextAreaElement) {
    editSelections.current = [
      { start: field.selectionStart, end: field.selectionEnd },
      ...editSelections.current,
    ].slice(0, 3);
  }
  function commitComposition(next: typeof composition, persist = true) {
    setLargePaste(null);
    compositionRef.current = next;
    setComposition(next);
    editSelections.current = [];
    if (persist) writeComposerDraft(draftKey, next.text, undefined, next.bindings);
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
  const {
    knownMentions,
    setMentionQuery,
    setMentionHighlightKey,
    setSlashQuery,
    selectedSkill,
    setSelectedSkill,
    selectedLoomCommand,
    setSelectedLoomCommand,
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
    onLoomCommandAction,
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
        setSelectedLoomCommand(null);
        setSlashQuery(null);
        setSelectedSkill(entry);
        window.setTimeout(() => textareaRef.current?.focus(), 40);
      }),
    [setSelectedLoomCommand, setSelectedSkill, setSlashQuery],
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
  const {
    textareaRef,
    onTextareaScroll,
    mirrorRef,
    attachButtonRef,
    composerActionsRef,
    composerBarRef,
    composerFieldRef,
    expanded,
  } = useComposerLayout(
    draft,
    selectedSkill !== null || Boolean(sideQuestionMode) || (contextChips?.length ?? 0) > 0,
  );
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
    completedSelection.current = selection.start === selection.end ? selection.start : null;
    textareaRef.current?.setSelectionRange(selection.start, selection.end);
    textareaRef.current?.focus();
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
  const canSend =
    draft.trim().length > 0 ||
    selectedSkill !== null ||
    Boolean(selectedLoomCommand?.allowEmptySubmit) ||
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

  function pickAttachments(files: FileList | readonly File[] | null) {
    if (!files?.length) return;
    if (onAttachmentPick(files)) markEdited();
  }

  function openFilePicker() {
    if (disabled) return;
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = ATTACHMENT_ACCEPT;
    input.addEventListener(
      "change",
      () => {
        pickAttachments(input.files);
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
    const hints = {
      before: editSelections.current,
      after: { start: nativeCaret, end: nativeEnd },
    };
    const edit = composing
      ? {
          text: nativeValue,
          bindings: updateComposerMentionBindings(
            current.text,
            nativeValue,
            current.bindings,
            hints,
          ),
          caret: null,
        }
      : resolveComposerMentionEdit(current.text, nativeValue, current.bindings, hints);
    const value = edit.text;
    const caret = edit.caret ?? nativeCaret;
    const end = edit.caret ?? nativeEnd;
    if (edit.caret !== null) pendingCaret.current = { start: caret, end };
    commitComposition({ text: value, bindings: edit.bindings });
    updatePickers(value, caret, end, edit.bindings);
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
      selectedSkill === null &&
      selectedLoomCommand === null &&
      openPageId === null;
    const clientNonce =
      retryNonce.current ??
      // A chat reopened before its unsettled send failed has not edited since
      // mount, so the nonce stored beside the saved draft is still this draft's.
      (revision === 0 && nonceRecoverable ? readComposerRetryNonce(draftKey) : null) ??
      newClientId();
    retryNonce.current = null;
    const submitted = compositionRef.current;
    const activeLoomCommand = selectedLoomCommand;
    const text = activeLoomCommand?.buildPrompt
      ? activeLoomCommand.buildPrompt(submitted.text)
      : serializeComposerPrompt(submitted.text, selectedSkill);
    const mentions = composerMentionsForPrompt(submitted.text, selectedSkill, submitted.bindings);
    const submission = beginComposerDraftSubmission(draftKey, draft);
    commitComposition({ text: "", bindings: [] }, false);
    setMentionQuery(null);
    setMentionHighlightKey(null);
    setSlashQuery(null);
    setSelectedSkill(null);
    setSelectedLoomCommand(null);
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
      const restored = { text: `${submitted.text} ${words}`, bindings: submitted.bindings };
      if (mountedRef.current && draftKeyRef.current === draftKey) {
        commitComposition(restored);
        setSelectedSkill(selectedSkill);
        setSelectedLoomCommand(activeLoomCommand);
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
    setSelectedSkill(selectedSkill);
    setSelectedLoomCommand(activeLoomCommand);
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const clipboardData = event.clipboardData;
    if (disabled || !clipboardData) return;
    const text = clipboardData.getData("text/plain");
    const files = isFilePaste(clipboardData);
    if (!files && text.length <= LARGE_PASTE_THRESHOLD) return;
    event.preventDefault();
    if (files) pickAttachments(clipboardData.files);
    if (!text) return;
    const textarea = event.currentTarget;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const before = compositionRef.current;
    rememberSelection(textarea);
    const caret = start + text.length;
    updateDraft(`${before.text.slice(0, start)}${text}${before.text.slice(end)}`, caret);
    pendingCaret.current = { start: caret, end: caret };
    if (!files) setLargePaste({ text, before, start, end });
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
    setSelectedSkill(null);
    setSelectedLoomCommand(null);
    const current = compositionRef.current;
    if (current.text.startsWith("/")) {
      pendingCaret.current = { start: 1, end: 1 };
      updatePickers(current.text, 1, 1, current.bindings);
    } else if (current.text.length === 0) {
      commitComposition({ text: "/", bindings: [] });
      pendingCaret.current = { start: 1, end: 1 };
      updatePickers("/", 1, 1, []);
    } else {
      const shiftedBindings = current.bindings.map((binding) => ({
        ...binding,
        start: binding.start + 2,
        end: binding.end + 2,
      }));
      const nextText = `/ ${current.text}`;
      commitComposition({ text: nextText, bindings: shiftedBindings });
      pendingCaret.current = { start: 1, end: 1 };
      updatePickers(nextText, 1, 1, shiftedBindings);
    }
    requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
  }

  const showComposerPlaceholder = draft.length === 0 && selectedSkill === null;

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

  const hasTargetContext =
    Boolean(focusedProject) ||
    (contextChips?.length ?? 0) > 0 ||
    Boolean(sideQuestionMode) ||
    selectedSkill !== null ||
    selectedLoomCommand !== null;
  const hasTopTray = pendingAttachments.length > 0 || hasTargetContext;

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
        {queueSlot ? (
          <div
            data-testid="composer-queue-overlay"
            className="pointer-events-none absolute inset-x-0 bottom-full z-30 [&>*]:pointer-events-auto"
          >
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
          className={`flex flex-col gap-2.5 rounded-[24px] border border-black/[0.08] transition-all focus-within:border-black/[0.16] [&_button:disabled]:pointer-events-auto dark:border-border dark:focus-within:border-input ${
            docked
              ? "bg-card px-4 pb-3 pt-3.5"
              : embedded
                ? "bg-card px-3.5 pb-2.5 pt-3 shadow-none"
                : "bg-white/95 px-4 pb-3 pt-3.5 shadow-[0_14px_36px_rgba(20,21,24,0.08),0_1px_3px_rgba(20,21,24,0.04)] backdrop-blur-md dark:bg-card"
          }`}
        >
          {hasTopTray ? (
            <div
              data-testid="composer-top-strip"
              className="flex flex-col gap-2 border-b border-border/55 pb-2.5"
            >
              <PendingAttachmentChips
                embedded
                attachments={pendingAttachments}
                onAddMore={disabled ? undefined : openFilePicker}
                onRemove={(attachment) => {
                  markEdited();
                  onRemoveAttachment(attachment);
                }}
              />
              {hasTargetContext ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {focusedProject ? (
                    <ComposerChip
                      data-testid="focused-project-chip"
                      variant="focus"
                      icon={
                        <span
                          aria-hidden="true"
                          className="size-1.5 shrink-0 rounded-full bg-[#2E9E5B]"
                        />
                      }
                      label={focusedProject.title}
                      removeLabel="取消项目聚焦"
                      onRemove={onDismissFocusedProject}
                    />
                  ) : null}
                  {contextChips?.map((chip) => (
                    <ComposerChip
                      key={chip.id}
                      variant={chip.variant ?? "default"}
                      data-testid={
                        chip.testId ??
                        (chip.onRemove ? "detail-selection-chip" : "detail-scope-chip")
                      }
                      icon={
                        chip.icon ?? (
                          <span
                            aria-hidden="true"
                            className="size-1.5 shrink-0 rounded-full bg-[#2E9E5B]"
                          />
                        )
                      }
                      label={chip.label}
                      removeLabel={chip.removeLabel}
                      onRemove={chip.onRemove}
                    />
                  ))}
                  {sideQuestionMode ? (
                    <ComposerChip
                      data-testid="side-question-chip"
                      variant="accent"
                      icon={
                        <MessageCircleQuestion
                          size={12}
                          className="shrink-0 text-foreground/75"
                        />
                      }
                      label="旁问"
                      removeLabel="退出旁问"
                      onRemove={() => onClearSideQuestion?.()}
                    />
                  ) : null}
                  {selectedSkill ? (
                    <ComposerChip
                      data-testid="skill-chip"
                      variant="accent"
                      icon={
                        <Sparkles
                          size={12}
                          className="shrink-0 text-foreground/75"
                        />
                      }
                      label={selectedSkill.name}
                      removeLabel={t`Remove skill ${selectedSkill.name}`}
                      onRemove={removeSkill}
                    />
                  ) : null}
                  {selectedLoomCommand ? (
                    <ComposerChip
                      data-testid="loom-command-chip"
                      variant="accent"
                      icon={
                        <Sparkles
                          size={12}
                          className="shrink-0 text-foreground/75"
                        />
                      }
                      label={selectedLoomCommand.label}
                      removeLabel={`移除 ${selectedLoomCommand.label}`}
                      onRemove={removeLoomCommand}
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
          <div
            ref={composerFieldRef}
            data-testid="composer-field"
            className="flex min-w-0 flex-wrap items-end gap-1.5"
          >
            <HoldToTalkStrip talk={talk} />
            <div className="relative min-w-[8rem] flex-1" hidden={talk.recording !== null}>
              <textarea
                ref={textareaRef}
                onScroll={onTextareaScroll}
                value={draft}
                onCompositionStart={() => setImeComposing(true)}
                onCompositionEnd={() => setImeComposing(false)}
                onBlur={() => setImeComposing(false)}
                onChange={(event) => {
                  completedSelection.current = null;
                  updateDraft(
                    event.target.value,
                    event.target.selectionStart,
                    event.target.selectionEnd,
                    (event.nativeEvent as InputEvent).isComposing,
                  );
                }}
                onBeforeInput={(event) => rememberSelection(event.currentTarget)}
                onSelect={(event) => {
                  const field = event.currentTarget;
                  if (pendingCaret.current !== null) return;
                  rememberSelection(field);
                  if (
                    completedSelection.current === field.selectionStart &&
                    field.selectionStart === field.selectionEnd
                  )
                    return;
                  completedSelection.current = null;
                  setMentionQuery(
                    composerMentionQuery(
                      field.value,
                      field.selectionStart,
                      field.selectionEnd,
                      knownMentions,
                      mentionBindings,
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
                onKeyDown={(event) => {
                  rememberSelection(event.currentTarget);
                  if (event.key === "Backspace" && draft.length === 0 && selectedSkill !== null) {
                    event.preventDefault();
                    removeSkill();
                    return;
                  }
                  if (
                    event.key === "Backspace" &&
                    draft.length === 0 &&
                    selectedSkill === null &&
                    selectedLoomCommand !== null
                  ) {
                    event.preventDefault();
                    removeLoomCommand();
                    return;
                  }
                  if (
                    event.key === "Backspace" &&
                    draft.length === 0 &&
                    selectedSkill === null &&
                    selectedLoomCommand === null &&
                    sideQuestionMode
                  ) {
                    event.preventDefault();
                    onClearSideQuestion?.();
                    return;
                  }
                  if (
                    event.key === "Backspace" &&
                    draft.length === 0 &&
                    selectedSkill === null &&
                    selectedLoomCommand === null &&
                    !sideQuestionMode &&
                    contextChips &&
                    contextChips.length > 0
                  ) {
                    const lastRemovable = [...contextChips].reverse().find((c) => c.onRemove);
                    if (lastRemovable?.onRemove) {
                      event.preventDefault();
                      lastRemovable.onRemove();
                      return;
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
                      completedSelection.current = event.currentTarget.selectionStart;
                      setSlashQuery(null);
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
                    completedSelection.current = event.currentTarget.selectionStart;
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
                disabled={disabled}
                placeholder={
                  showComposerPlaceholder
                    ? sideQuestionMode
                      ? "顺便问一句，不打断当前话题…"
                      : placeholderOverride
                        ? placeholderOverride
                        : selectedLoomCommand?.placeholder
                          ? selectedLoomCommand.placeholder
                          : queueOnRunning && running
                            ? "当前任务进行中，输入内容回车加入排队…"
                            : activeName
                              ? t`Message ${activeName}`
                              : t`Message…`
                    : undefined
                }
                aria-label={activeName ? t`Message ${activeName}` : t`Message`}
                role="combobox"
                aria-autocomplete="list"
                aria-haspopup="listbox"
                aria-expanded={mentionPickerOpen || showSlashPicker}
                aria-controls={
                  mentionPickerOpen
                    ? mentionListboxId
                    : showSlashPicker
                      ? slashListboxId
                      : undefined
                }
                aria-activedescendant={activeOptionId}
                name="chat-message"
                autoComplete="off"
                dir="auto"
                rows={1}
                className={`${COMPOSER_TEXT} block max-h-25 min-h-[24px] w-full resize-none overflow-y-auto bg-transparent caret-foreground outline-none placeholder:text-muted-foreground selection:bg-ring/30 disabled:opacity-40 forced-colors:text-[CanvasText] ${imeComposing ? "text-foreground" : "text-transparent selection:text-transparent"}`}
              />
              <ComposerMentionHighlights
                ref={mirrorRef}
                text={draft}
                bindings={mentionBindings}
                targets={mentionTargets ?? []}
                className={`${COMPOSER_TEXT} pointer-events-none absolute inset-0 overflow-y-hidden text-foreground [unicode-bidi:plaintext] forced-colors:hidden ${disabled ? "opacity-40" : ""} ${imeComposing ? "invisible" : ""}`}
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
                      aria-label="更多输入能力"
                      data-testid="composer-plus-trigger"
                      disabled={disabled}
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
                      <FileText
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                      <span>附加文件</span>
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
                      <span>使用技能</span>
                    </button>
                    {onPickDesignSystem ? (
                      <button
                        type="button"
                        onClick={() => {
                          setPlusMenuOpen(false);
                          onPickDesignSystem();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-body-sm text-foreground transition-colors hover:bg-muted"
                      >
                        <Palette
                          className="size-4 shrink-0 text-muted-foreground"
                        />
                        <span>选择设计规范</span>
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
                        <Layers
                          className="size-4 shrink-0 text-muted-foreground"
                        />
                        <span>导入 Figma</span>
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
                        <span>教一项任务</span>
                      </button>
                    ) : null}
                    {onToggleSideQuestion ? (
                      <>
                        <div className="my-1 border-t border-border/70" />
                        <button
                          type="button"
                          onClick={() => {
                            setPlusMenuOpen(false);
                            onToggleSideQuestion();
                            requestAnimationFrame(() =>
                              textareaRef.current?.focus({ preventScroll: true }),
                            );
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-start text-body-sm text-foreground transition-colors hover:bg-muted"
                        >
                          <MessageCircleQuestion
                            className="size-4 shrink-0 text-muted-foreground"
                          />
                          <span className="flex-1">旁问</span>
                          {sideQuestionMode ? (
                            <Check className="size-3.5 shrink-0 text-foreground" />
                          ) : null}
                        </button>
                      </>
                    ) : null}
                  </PopoverContent>
                ) : null}
              </Popover>
              {!docked && !embedded && !talk.recording && !running && draft.length === 0 ? (
                <span className="hidden truncate text-label text-muted-foreground/80 md:inline">
                  键入 @ 提及或 / 指令
                </span>
              ) : null}
            </div>
            <ComposerActions
              actionsRef={composerActionsRef}
              expanded={true}
              talk={talk}
              running={running}
              canQueueSend={Boolean(queueOnRunning && running && canSend && !sending && !disabled)}
              showTalk={Boolean(phoneCallsEnabled) && draft.trim().length === 0}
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
