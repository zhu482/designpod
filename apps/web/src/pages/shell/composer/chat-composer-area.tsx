import { useLingui } from "@lingui/react/macro";
import { onLoomCanvasEvent } from "@loom/canvas-workbench";
import { buildPresentationScopedPrompt } from "@loom/canvas-host/panels/presentation";
import { buildWebPageScopedPrompt } from "@loom/canvas-host/panels/webpage";
import type { AgentSkillCatalogEntry, Bot, Group, ThreadSnapshot } from "@opendesignbot/contracts";
import { messageAuthorName } from "@opendesignbot/core";
import { toast } from "@opendesignbot/ui-web";
import { Layers, Sparkles } from "lucide-react";
import type { ComponentProps } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TRANSCRIPT_CONTENT_PADDING } from "../../../lib/chat/transcript-layout";
import type { QueuedComposerMessage } from "../../../lib/composer/composer-queue";
import {
  clearComposerQueue,
  enqueueComposerMessage,
  getComposerQueue,
  removeComposerQueuedMessage,
  reorderComposerQueuedMessages,
  restoreComposerQueuedMessageFront,
  setComposerQueuePaused,
  shiftComposerQueuedMessage,
  updateComposerQueuedMessageText,
  useComposerQueue,
} from "../../../lib/composer/composer-queue";
import type { UserMessageContextTag } from "../../../lib/loom/chat-message-display";
import {
  encodeHiddenContextPrompt,
  LOOM_HIDDEN_CONTEXT_START,
} from "../../../lib/loom/chat-message-display";
import { loomDesignSystemsApi, loomPersonalAssetsApi } from "../../../lib/loom/loom-api-client";
import type { ArtifactTarget } from "../../../lib/pages/artifact-open";
import { LoomChatDesignSystemPickerModal } from "../../../components/design-system/LoomChatDesignSystemPickerModal";
import type { Panel } from "../right-panel-state";
import type { SettingsSection } from "../shell-overlay-url";
import type { FocusedCanvasCard } from "./canvas-focus-context";
import {
  buildFocusedCanvasCardsContext,
  buildSilentCanvasProjectContext,
  formatFocusedCardChipLabel,
} from "./canvas-focus-context";
import { Composer } from "./composer";
import { ComposerModelPicker } from "./composer-model-picker";
import { ComposerQueueTray } from "./composer-queue-tray";
import {
  buildLoomMentionContextBlock,
  extractMentionDesignSystemId,
  LOOM_SLASH_COMMANDS,
} from "./loom-composer-ecosystem";
import type { useComposerActions } from "./use-composer-actions";

type ComposerProps = ComponentProps<typeof Composer>;

export interface CanvasDetailComposerSelection {
  tag: string;
  path: string;
  label: string;
  chipLabel: string;
  text: string;
  html: string;
}

export interface CanvasDetailComposerScope {
  kind: "webpage" | "presentation";
  filePath: string;
  fileName: string;
  scopeLabel: string;
  placeholder: string;
  slideIndex?: number;
  totalSlides?: number;
  slideTitle?: string;
  outline?: string;
  selections: readonly CanvasDetailComposerSelection[];
  onRemoveSelection: (path: string) => void;
  onClearSelections: () => void;
  onBeforeSend?: () => Promise<void>;
}

/** The open chat's composer, under the transcript, with the teaching notice above it. */
export function ChatComposerArea({
  composer,
  inGroup,
  groupId,
  active,
  activeGroup,
  activeSnapshot,
  meId,
  memberName,
  recordingSkill,
  running,
  enterToSend,
  sendColors,
  modelPicker,
  onBotSaved,
  phoneCallsEnabled,
  dictationTranscribe,
  artifactTarget,
  mentionTargets,
  agentSkills,
  onSlashOpen,
  openSettings,
  openChatSettings,
  setPanel,
  setModelFocusRequest,
  focusedLoomProject,
  onDismissFocusedLoomProject,
  focusedCanvasCards,
  onDismissFocusedCanvasCard,
  activeCanvasProject,
  onImportFigma,
  onTeachTask,
  onStopTeaching,
  teachBusy = false,
  loomAgentId,
  onOpenLibrary,
  onOpenWorkflows,
  onOpenSchedule,
  onOpenInspiration,
  canvasDetailScope,
  embedded = false,
}: {
  composer: ReturnType<typeof useComposerActions>;
  inGroup: boolean;
  groupId: string | undefined;
  active: Bot | undefined;
  activeGroup: Group | undefined;
  activeSnapshot: ThreadSnapshot | null;
  meId: string | undefined;
  memberName: (botId: string | undefined) => string | undefined;
  recordingSkill: boolean;
  running: boolean;
  enterToSend: boolean;
  sendColors?: ComposerProps["sendColors"];
  /** The model picker's keyboard state, or null when the composer shows no model. */
  modelPicker: Omit<
    ComponentProps<typeof ComposerModelPicker>,
    "bot" | "disabled" | "onSaved" | "onConnect"
  > | null;
  onBotSaved: (bot: Bot) => void;
  phoneCallsEnabled: boolean;
  dictationTranscribe: boolean | undefined;
  artifactTarget: ArtifactTarget;
  mentionTargets: ComposerProps["mentionTargets"];
  agentSkills: AgentSkillCatalogEntry[];
  onSlashOpen: () => void;
  openSettings: (section: SettingsSection) => void;
  openChatSettings: (kind: "bot" | "group", id: string) => void;
  setPanel: (panel: Panel) => void;
  setModelFocusRequest: (request: number) => void;
  focusedLoomProject?: { id: string; title: string } | null;
  onDismissFocusedLoomProject?: () => void;
  focusedCanvasCards?: readonly FocusedCanvasCard[] | undefined;
  onDismissFocusedCanvasCard?: ((id: string) => void) | undefined;
  activeCanvasProject?: { id: string; title: string } | null | undefined;
  onImportFigma?: () => void;
  onTeachTask?: () => void;
  onStopTeaching?: () => void;
  teachBusy?: boolean;
  loomAgentId?: string | undefined;
  onOpenLibrary?: (() => void) | undefined;
  onOpenWorkflows?: (() => void) | undefined;
  onOpenSchedule?: (() => void) | undefined;
  onOpenInspiration?: (() => void) | undefined;
  canvasDetailScope?: CanvasDetailComposerScope | null;
  /** Compact embedded styling (used by the floating Agent Dock popover). */
  embedded?: boolean;
}) {
  const { t } = useLingui();
  const [sideQuestionMode, setSideQuestionMode] = useState(false);
  const [designSystemPickerOpen, setDesignSystemPickerOpen] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [stagedContexts, setStagedContexts] = useState<
    Array<{ id: string; kind: "canvas" | "figma"; label: string; hiddenContext: string }>
  >([]);
  const [sendingNow, setSendingNow] = useState(false);
  const chatKey = inGroup ? `group:${groupId}` : `bot:${active?.id}`;
  const { items: queuedMessages, paused: queuePaused } = useComposerQueue(chatKey);
  const drainingQueueRef = useRef(false);
  const prevRunningRef = useRef(running);
  const prevDrainChatKeyRef = useRef(chatKey);
  useEffect(() => {
    setSideQuestionMode(false);
    setDraftText("");
    setStagedContexts([]);
  }, [chatKey]);

  useEffect(() => {
    const onStageContext = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          id?: string;
          kind?: "canvas" | "figma";
          label?: string;
          hiddenContext?: string;
          suggestedInput?: string;
        }>
      ).detail;
      if (!detail?.id || !detail.label || !detail.hiddenContext) return;
      const nextItem = {
        id: detail.id,
        kind: detail.kind === "figma" ? ("figma" as const) : ("canvas" as const),
        label: detail.label,
        hiddenContext: detail.hiddenContext,
      };
      setStagedContexts((prev) =>
        prev.some((item) => item.id === nextItem.id)
          ? prev.map((item) => (item.id === nextItem.id ? nextItem : item))
          : [...prev, nextItem],
      );
      if (detail.suggestedInput) {
        const textarea = document.querySelector<HTMLTextAreaElement>(
          '[data-testid="composer-bar"] textarea[name="chat-message"]',
        );
        if (textarea && !textarea.value.trim()) {
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLTextAreaElement.prototype,
            "value",
          )?.set;
          if (setter) setter.call(textarea, detail.suggestedInput);
          else textarea.value = detail.suggestedInput;
          textarea.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
    };
    return onLoomCanvasEvent("loom:stage-composer-context", (_detail, event) =>
      onStageContext(event),
    );
  }, []);

  const { replyTarget } = composer;
  const replyTargetName = replyTarget
    ? messageAuthorName(replyTarget, meId, (botId) => memberName(botId) ?? active?.name, {
        you: t`You`,
        bot: t`Bot`,
      })
    : undefined;
  const detailContextChips = useMemo(() => {
    const chips: NonNullable<ComposerProps["contextChips"]>[number][] = [];
    if (canvasDetailScope) {
      chips.push({
        id: `scope:${canvasDetailScope.filePath}:${canvasDetailScope.slideIndex ?? 0}`,
        label: canvasDetailScope.scopeLabel,
      });
      for (const sel of canvasDetailScope.selections) {
        chips.push({
          id: `sel:${sel.path}`,
          label: sel.chipLabel,
          icon: <Sparkles size={12} className="shrink-0 text-muted-foreground" />,
          removeLabel: `移除 ${sel.chipLabel}`,
          onRemove: () => canvasDetailScope.onRemoveSelection(sel.path),
        });
      }
    } else if (focusedCanvasCards && focusedCanvasCards.length > 0) {
      const visibleCards =
        focusedCanvasCards.length > 3 ? focusedCanvasCards.slice(0, 2) : focusedCanvasCards;
      for (const card of visibleCards) {
        chips.push({
          id: `focus-card:${card.id}`,
          label: formatFocusedCardChipLabel(card),
          variant: "focus",
          testId: "focused-card-chip",
          removeLabel: `取消聚焦 ${card.title}`,
          onRemove: onDismissFocusedCanvasCard
            ? () => onDismissFocusedCanvasCard(card.id)
            : undefined,
        });
      }
      if (focusedCanvasCards.length > 3) {
        const overflowCards = focusedCanvasCards.slice(2);
        chips.push({
          id: "focus-card:overflow",
          label: `另含 ${overflowCards.length} 张卡片`,
          variant: "focus",
          testId: "focused-card-chip-overflow",
          removeLabel: "取消其余卡片聚焦",
          onRemove: onDismissFocusedCanvasCard
            ? () => {
                for (const card of overflowCards) {
                  onDismissFocusedCanvasCard(card.id);
                }
              }
            : undefined,
        });
      }
    }
    for (const ctx of stagedContexts) {
      chips.push({
        id: `staged:${ctx.id}`,
        label: ctx.label,
        icon: <Layers size={12} className="shrink-0 text-foreground/75" />,
        removeLabel: `移除引用 ${ctx.label}`,
        onRemove: () => setStagedContexts((prev) => prev.filter((item) => item.id !== ctx.id)),
      });
    }
    return chips.length > 0 ? chips : undefined;
  }, [canvasDetailScope, focusedCanvasCards, onDismissFocusedCanvasCard, stagedContexts]);
  const dispatchQueuedItem = useCallback(
    async (targetChatKey: string, item: QueuedComposerMessage) => {
      const accepted = await composer.sendMessage(
        item.payloadText,
        item.mentions,
        item.clientNonce,
        item.imageHandling,
        item.files,
      );
      if (accepted === false) {
        restoreComposerQueuedMessageFront(targetChatKey, item);
        setComposerQueuePaused(targetChatKey, true);
      }
    },
    [composer],
  );

  useEffect(() => {
    const wasRunning = prevRunningRef.current;
    const chatChanged = prevDrainChatKeyRef.current !== chatKey;
    prevRunningRef.current = running;
    prevDrainChatKeyRef.current = chatKey;
    if (
      !chatChanged &&
      wasRunning &&
      !running &&
      (activeSnapshot?.run?.status === "failed" || Boolean(composer.displayedRunError))
    ) {
      if (queuedMessages.length > 0) {
        setComposerQueuePaused(chatKey, true);
      }
      return;
    }
    if (
      running ||
      composer.sending ||
      queuePaused ||
      queuedMessages.length === 0 ||
      drainingQueueRef.current ||
      recordingSkill
    ) {
      return;
    }
    const next = shiftComposerQueuedMessage(chatKey);
    if (!next) return;
    drainingQueueRef.current = true;
    void dispatchQueuedItem(chatKey, next).finally(() => {
      drainingQueueRef.current = false;
    });
  }, [
    activeSnapshot?.run?.status,
    chatKey,
    composer.displayedRunError,
    composer.sending,
    dispatchQueuedItem,
    queuePaused,
    queuedMessages.length,
    recordingSkill,
    running,
  ]);

  const handleStopWithQueue = useCallback(async () => {
    if (getComposerQueue(chatKey).length > 0) {
      setComposerQueuePaused(chatKey, true);
    }
    await composer.stopRun();
  }, [chatKey, composer]);

  const handleSendQueuedNow = useCallback(
    async (id: string) => {
      if (drainingQueueRef.current || composer.sending) return;
      const item = removeComposerQueuedMessage(chatKey, id);
      if (!item) return;
      drainingQueueRef.current = true;
      setSendingNow(true);
      try {
        if (running) {
          await composer.stopRun();
        }
        await dispatchQueuedItem(chatKey, item);
      } finally {
        drainingQueueRef.current = false;
        setSendingNow(false);
      }
    },
    [chatKey, composer, dispatchQueuedItem, running],
  );

  const handleUpdateQueuedText = useCallback(
    (id: string, nextText: string) => {
      updateComposerQueuedMessageText(chatKey, id, nextText);
    },
    [chatKey],
  );

  const handleReorderQueued = useCallback(
    (fromId: string, toId: string) => {
      reorderComposerQueuedMessages(chatKey, fromId, toId);
    },
    [chatKey],
  );

  const handleRemoveQueued = useCallback(
    (id: string) => {
      removeComposerQueuedMessage(chatKey, id);
    },
    [chatKey],
  );

  const handleResumeQueue = useCallback(() => {
    setComposerQueuePaused(chatKey, false);
  }, [chatKey]);

  const handleClearQueue = useCallback(() => {
    clearComposerQueue(chatKey);
  }, [chatKey]);

  if (!active && !activeGroup) return null;

  const enqueuePreparedMessage = (input: {
    displayText: string;
    payloadText: string;
    mentions: Parameters<ComposerProps["onSend"]>[1];
    clientNonce: string;
    imageHandling?: "file";
    tags: readonly UserMessageContextTag[];
  }) => {
    const files = composer.activePendingAttachments.map((attachment) => attachment.file);
    const contextLabels = Array.from(
      new Set(input.tags.map((tag) => tag.label).filter(Boolean)),
    );
    enqueueComposerMessage(chatKey, {
      displayText: input.displayText || (files.length > 0 ? `[${files.length} 个附件]` : ""),
      payloadText: input.payloadText,
      mentions: input.mentions,
      clientNonce: input.clientNonce,
      ...(input.imageHandling ? { imageHandling: input.imageHandling } : {}),
      contextLabels,
      files,
      fileNames: files.map((file) => file.name),
    });
    const threadKey = inGroup ? groupId : active?.id;
    if (files.length > 0 && threadKey) {
      composer.discardThreadAttachments(threadKey);
    }
    if (canvasDetailScope) {
      canvasDetailScope.onClearSelections();
    }
    if (sideQuestionMode) setSideQuestionMode(false);
    if (stagedContexts.length > 0) setStagedContexts([]);
    composer.clearReply();
    if (running && queuePaused) {
      setComposerQueuePaused(chatKey, false);
    }
    return true;
  };

  const sendWithProjectContext: ComposerProps["onSend"] = async (
    draft,
    mentions,
    clientNonce,
    imageHandling,
  ) => {
    const trimmed = draft.trim();
    const targetAgent = loomAgentId || active?.id || (groupId ? `group-${groupId}` : "");
    const stagedLibraryPaths = new Map<string, string>();
    const designSystemMarkdowns = new Map<string, { readonly name: string; readonly markdown: string }>();
    const libraryMentions = mentions.filter(
      (mention) => mention.kind === "library_asset" && !extractMentionDesignSystemId(mention),
    );
    const designSystemMentions = Array.from(
      new Set(
        mentions
          .map((mention) => extractMentionDesignSystemId(mention))
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const stageAssetInWorkspace = loomPersonalAssetsApi.useInWorkspace;
    if (libraryMentions.length > 0 && targetAgent) {
      const settled = await Promise.allSettled(
        libraryMentions.map((mention) =>
          stageAssetInWorkspace({ assetId: mention.id, agentId: targetAgent }),
        ),
      );
      settled.forEach((result, index) => {
        const mention = libraryMentions[index];
        if (result.status === "fulfilled" && mention && result.value.file?.path) {
          stagedLibraryPaths.set(mention.id, result.value.file.path);
        }
      });
    }
    if (designSystemMentions.length > 0) {
      const settled = await Promise.allSettled(
        designSystemMentions.map((dsId) => loomDesignSystemsApi.get(dsId)),
      );
      settled.forEach((result, index) => {
        const dsId = designSystemMentions[index];
        if (result.status === "fulfilled" && dsId && result.value.asset?.markdown) {
          designSystemMarkdowns.set(dsId, {
            name: result.value.asset.name,
            markdown: result.value.asset.markdown,
          });
        }
      });
    }
    const loomMentionContext = buildLoomMentionContextBlock(
      mentions,
      stagedLibraryPaths,
      designSystemMarkdowns,
    );
    const mentionContextTags: UserMessageContextTag[] = [];
    const seenMentionTags = new Set<string>();
    for (const mention of mentions) {
      const tagKind: UserMessageContextTag["kind"] | null =
        mention.kind === "canvas_card"
          ? "canvas"
          : mention.kind === "library_asset"
            ? "attachment"
            : mention.kind === "workflow"
              ? "task"
              : null;
      if (!tagKind) continue;
      const key = `${tagKind}:${mention.id}`;
      if (seenMentionTags.has(key)) continue;
      seenMentionTags.add(key);
      mentionContextTags.push({ kind: tagKind, label: `@${mention.name}` });
    }

    const extraStagedTags: UserMessageContextTag[] = [
      ...stagedContexts.map((ctx) => ({ kind: ctx.kind, label: ctx.label })),
      ...mentionContextTags,
    ];
    const extraStagedHidden = [
      ...stagedContexts.map((ctx) => ctx.hiddenContext),
      ...(loomMentionContext ? [loomMentionContext] : []),
    ]
      .filter(Boolean)
      .join("\n\n");

    if (canvasDetailScope && trimmed) {
      await canvasDetailScope.onBeforeSend?.();
      const scopedPrompt =
        canvasDetailScope.kind === "webpage"
          ? buildWebPageScopedPrompt({
              filePath: canvasDetailScope.filePath,
              fileName: canvasDetailScope.fileName,
              userPrompt: trimmed,
              selections: canvasDetailScope.selections,
            })
          : buildPresentationScopedPrompt({
              filePath: canvasDetailScope.filePath,
              fileName: canvasDetailScope.fileName,
              slideIndex: canvasDetailScope.slideIndex ?? 0,
              totalSlides: canvasDetailScope.totalSlides ?? 1,
              ...(canvasDetailScope.slideTitle ? { slideTitle: canvasDetailScope.slideTitle } : {}),
              ...(canvasDetailScope.outline ? { outline: canvasDetailScope.outline } : {}),
              userPrompt: trimmed,
              selections: canvasDetailScope.selections,
            });
      const detailTags: UserMessageContextTag[] = [
        { kind: "scope", label: canvasDetailScope.scopeLabel },
        ...canvasDetailScope.selections.map((sel) => ({
          kind: "selection" as const,
          label: sel.chipLabel,
        })),
        ...(sideQuestionMode ? [{ kind: "side" as const, label: "旁问" }] : []),
        ...extraStagedTags,
      ];
      const detailHiddenParts = [
        ...(sideQuestionMode
          ? ["[旁问 · 请简短直接回答以下插话问题，不要偏离或重置当前主线任务]"]
          : []),
        extraStagedHidden,
        scopedPrompt,
      ].filter(Boolean);
      const encoded = encodeHiddenContextPrompt({
        visibleText: trimmed,
        hiddenContext: detailHiddenParts.join("\n\n"),
        tags: detailTags,
      });
      if (running || composer.sending || (!queuePaused && queuedMessages.length > 0)) {
        return enqueuePreparedMessage({
          displayText: trimmed,
          payloadText: encoded,
          mentions,
          clientNonce,
          imageHandling,
          tags: detailTags,
        });
      }
      const accepted = await composer.sendMessage(encoded, mentions, clientNonce, imageHandling);
      if (accepted !== false) {
        canvasDetailScope.onClearSelections();
        if (sideQuestionMode) setSideQuestionMode(false);
        if (stagedContexts.length > 0) setStagedContexts([]);
      }
      return accepted;
    }

    const alreadyWrapped = trimmed.includes(LOOM_HIDDEN_CONTEXT_START);
    const hasSidePrefix = trimmed.startsWith("[旁问");
    const hasFocusPrefix = trimmed.startsWith("[当前聚焦项目：");
    const focusedCardsCtx =
      !canvasDetailScope && focusedCanvasCards && focusedCanvasCards.length > 0
        ? buildFocusedCanvasCardsContext(focusedCanvasCards)
        : { tags: [], hiddenContext: "" };
    const hasPayload =
      Boolean(trimmed) ||
      Boolean(extraStagedHidden) ||
      composer.activePendingAttachments.length > 0;
    const silentProjectHidden =
      !focusedLoomProject && activeCanvasProject && hasPayload && !hasFocusPrefix
        ? buildSilentCanvasProjectContext(activeCanvasProject)
        : "";
    const tags: UserMessageContextTag[] = [
      ...(focusedLoomProject && hasPayload && !hasFocusPrefix
        ? [{ kind: "focus" as const, label: focusedLoomProject.title }]
        : []),
      ...(hasPayload ? focusedCardsCtx.tags : []),
      ...(sideQuestionMode && trimmed && !hasSidePrefix
        ? [{ kind: "side" as const, label: "旁问" }]
        : []),
      ...extraStagedTags,
    ];
    const hiddenParts = [
      ...(focusedLoomProject && hasPayload && !hasFocusPrefix
        ? [`[当前聚焦项目：${focusedLoomProject.title} (project_id: ${focusedLoomProject.id})]`]
        : []),
      ...(silentProjectHidden ? [silentProjectHidden] : []),
      ...(hasPayload && focusedCardsCtx.hiddenContext ? [focusedCardsCtx.hiddenContext] : []),
      ...(sideQuestionMode && trimmed && !hasSidePrefix
        ? ["[旁问 · 请简短直接回答以下插话问题，不要偏离或重置当前主线任务]"]
        : []),
      ...(extraStagedHidden ? [extraStagedHidden] : []),
    ];

    const nextDraft =
      !alreadyWrapped && hiddenParts.length > 0 && hasPayload
        ? encodeHiddenContextPrompt({
            visibleText: draft,
            hiddenContext: hiddenParts.join("\n\n"),
            tags,
          })
        : draft;

    if (running || composer.sending || (!queuePaused && queuedMessages.length > 0)) {
      return enqueuePreparedMessage({
        displayText: trimmed,
        payloadText: nextDraft,
        mentions,
        clientNonce,
        imageHandling,
        tags,
      });
    }

    const accepted = await composer.sendMessage(nextDraft, mentions, clientNonce, imageHandling);
    if (accepted !== false) {
      if (sideQuestionMode) setSideQuestionMode(false);
      if (stagedContexts.length > 0) setStagedContexts([]);
    }
    return accepted;
  };
  return (
    // Let messages continue behind the composer's rounded top corners.
    <div className={embedded ? "relative z-30 shrink-0" : "pointer-events-none relative z-30 -mt-7"}>
      <div className="pointer-events-none absolute inset-x-0 bottom-full mb-1.5 flex flex-col gap-1.5">
        {recordingSkill ? (
          <div className={`pointer-events-none flex justify-start ${TRANSCRIPT_CONTENT_PADDING}`}>
            <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-white/80 bg-card/95 px-3 py-1.5 text-label font-medium text-foreground shadow-[0_2px_10px_rgba(20,21,24,0.06)] backdrop-blur-md dark:border-border">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 animate-pulse rounded-full bg-destructive"
              />
              <span>正在录制教学任务（停止后即可继续对话）</span>
              {onStopTeaching ? (
                <button
                  type="button"
                  disabled={teachBusy}
                  onClick={onStopTeaching}
                  className="rounded-full bg-primary px-3 py-0.5 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50"
                >
                  停止教学
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      <Composer
        key={chatKey}
        draftKey={chatKey}
        embedded={embedded}
        enterToSend={enterToSend}
        sendColors={sendColors}
        modelPicker={
          modelPicker && active && !inGroup ? (
            <ComposerModelPicker
              bot={active}
              disabled={recordingSkill}
              {...modelPicker}
              onConnect={() => openSettings("models")}
              onSaved={onBotSaved}
            />
          ) : undefined
        }
        activeName={inGroup ? (activeGroup?.name ?? activeSnapshot?.groupName) : active?.name}
        running={running}
        disabled={recordingSkill}
        pendingAttachments={composer.activePendingAttachments}
        attachmentNotice={composer.attachmentNotice}
        sendError={composer.sendError}
        imageConfirmation={composer.imageConfirmation}
        onDraftEdited={composer.clearImageConfirmation}
        onDraftTextChange={setDraftText}
        onOpenModels={() => {
          // A group's failed run belongs to one member; change that bot's model.
          const failedBotId =
            inGroup && composer.displayedRunError ? activeSnapshot?.run?.botId : null;
          if (active && !inGroup) {
            setPanel("settings");
            setModelFocusRequest(Date.now());
          } else if (failedBotId) {
            openChatSettings("bot", failedBotId);
            setModelFocusRequest(Date.now());
          } else openSettings("models");
        }}
        onOpenConnections={() => openSettings("models")}
        onOpenBilling={() => openSettings("billing")}
        runError={composer.displayedRunError}
        runErrorId={composer.displayedRunErrorId}
        onRunErrorPresented={composer.handleRunErrorPresented}
        onDismissError={composer.dismissComposerError}
        onRetryRun={composer.retryRun}
        sending={composer.sending}
        onAttachmentPick={composer.onAttachmentPick}
        onRemoveAttachment={composer.removeAttachment}
        onSend={sendWithProjectContext}
        onStop={handleStopWithQueue}
        queueOnRunning={true}
        queueSlot={
          <ComposerQueueTray
            items={queuedMessages}
            paused={queuePaused}
            running={running}
            busy={sendingNow || composer.sending}
            onSendNow={(id) => void handleSendQueuedNow(id)}
            onUpdateText={handleUpdateQueuedText}
            onReorder={handleReorderQueued}
            onRemove={handleRemoveQueued}
            onResume={handleResumeQueue}
            onClear={handleClearQueue}
          />
        }
        onPickDesignSystem={() => setDesignSystemPickerOpen(true)}
        onImportFigma={onImportFigma}
        onTeachTask={onTeachTask}
        sideQuestionMode={sideQuestionMode}
        onToggleSideQuestion={() => setSideQuestionMode((prev) => !prev)}
        onClearSideQuestion={() => setSideQuestionMode(false)}
        placeholderOverride={canvasDetailScope?.placeholder}
        contextChips={detailContextChips}
        focusedProject={focusedLoomProject}
        onDismissFocusedProject={onDismissFocusedLoomProject}
        phoneCallsEnabled={phoneCallsEnabled}
        dictationTranscribe={dictationTranscribe}
        artifactTarget={artifactTarget}
        replyTarget={replyTarget}
        replyQuote={composer.replyQuote}
        replyTargetName={replyTargetName}
        onClearReply={composer.clearReply}
        mentionTargets={mentionTargets}
        agentSkills={agentSkills}
        loomCommands={LOOM_SLASH_COMMANDS}
        onSlashOpen={onSlashOpen}
        onLoomCommandAction={(command) => {
          if (command.id === "pick-design-system") {
            setDesignSystemPickerOpen(true);
            return;
          }
          if (command.id === "open-workflows") {
            onOpenWorkflows?.();
            return;
          }
          if (command.id === "open-schedule") {
            onOpenSchedule?.();
            return;
          }
          if (command.id === "open-inspiration") {
            onOpenInspiration?.();
            return;
          }
          if (command.id === "open-library") {
            onOpenLibrary?.();
          }
        }}
      />
      <LoomChatDesignSystemPickerModal
        open={designSystemPickerOpen}
        onClose={() => setDesignSystemPickerOpen(false)}
        onSelect={async (summary) => {
          try {
            const res = await loomDesignSystemsApi.get(summary.id);
            const asset = res.asset;
            const clippedMd = asset.markdown.trim().slice(0, 24_000);
            const nextItem = {
              id: `design-system:${asset.id}`,
              kind: "canvas" as const,
              label: `设计规范 · ${asset.name}`,
              hiddenContext: `[引用设计规范：${asset.name}（id: ${asset.id}）]\n请严格遵循以下 DESIGN.md 中的配色、字体、圆角与材质工艺规范：\n\`\`\`markdown\n${clippedMd}\n\`\`\``,
            };
            setStagedContexts((prev) =>
              prev.some((item) => item.id === nextItem.id)
                ? prev.map((item) => (item.id === nextItem.id ? nextItem : item))
                : [...prev, nextItem],
            );
            requestAnimationFrame(() => {
              const textarea = document.querySelector<HTMLTextAreaElement>(
                '[data-testid="composer-bar"] textarea[name="chat-message"]',
              );
              textarea?.focus();
            });
          } catch (err) {
            toast.error(err instanceof Error ? err.message : "加载设计规范详情失败");
          }
        }}
      />
    </div>
  );
}
