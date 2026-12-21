import { buildPresentationScopedPrompt } from "@designpod/canvas-host/panels/presentation";
import type { LoomTimelineDetailScope } from "@designpod/canvas-host/panels/storyboard";
import { buildTimelineScopedPrompt } from "@designpod/canvas-host/panels/storyboard";
import { buildWebPageScopedPrompt } from "@designpod/canvas-host/panels/webpage";
import { onLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import type { AgentSkillCatalogEntry, Bot, Group, ThreadSnapshot } from "@designpod/contracts";
import { messageAuthorName, resolveComposerSendPlan } from "@designpod/core";
import { toast } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { Layers, Sparkles, Waypoints } from "lucide-react";
import type { ComponentProps } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoomChatDesignSystemPickerModal } from "../../../components/design-system/LoomChatDesignSystemPickerModal";
import { TRANSCRIPT_CONTENT_PADDING } from "../../../lib/chat/transcript-layout";
import {
  replaceComposerQueueSnapshot,
  useComposerQueue,
} from "../../../lib/composer/composer-queue";
import type { SharedQueueTarget } from "../../../lib/composer/shared-composer-queue-api";
import {
  clearSharedComposerQueue,
  enqueueSharedComposerMessage,
  fetchSharedComposerQueue,
  removeSharedComposerMessage,
  reorderSharedComposerQueue,
  sendNowSharedComposerMessage,
  setSharedComposerQueuePaused,
  updateSharedComposerMessageText,
} from "../../../lib/composer/shared-composer-queue-api";
import type { UserMessageContextTag } from "../../../lib/loom/chat-message-display";
import {
  DESIGNPOD_HIDDEN_CONTEXT_START,
  encodeHiddenContextPrompt,
} from "../../../lib/loom/chat-message-display";
import {
  encodeLoomAgentFileUrl,
  loomDesignSystemsApi,
  loomPersonalAssetsApi,
} from "../../../lib/loom/loom-api-client";
import type { ArtifactTarget } from "../../../lib/pages/artifact-open";
import { subscribeComposerQueueChanged } from "../../../lib/query/space-changes";
import type { Panel } from "../right-panel-state";
import type { SettingsSection } from "../shell-overlay-url";
import type { FocusedCanvasCard } from "./canvas-focus-context";
import {
  buildFocusedCanvasCardsContext,
  buildSilentCanvasProjectContext,
  formatFocusedCardTitle,
  parseFocusedCanvasCards,
} from "./canvas-focus-context";
import { Composer } from "./composer";
import { CanvasCardKindIcon } from "./composer-context-strip";
import { ComposerModelPicker } from "./composer-model-picker";
import { ComposerQueueTray } from "./composer-queue-tray";
import { ComposerTelemetryPopover } from "./composer-telemetry-popover";
import {
  buildLoomMentionContextBlock,
  DESIGNPOD_SLASH_COMMANDS,
  extractMentionDesignSystemId,
  getLoomSlashCommands,
} from "./loom-composer-ecosystem";
import type { useComposerActions } from "./use-composer-actions";
import type { WorkflowComposerScope } from "./workflow-focus-context";
import {
  buildWorkflowScopeContext,
  formatWorkflowNodeChipLabel,
  getWorkflowSlashCommands,
} from "./workflow-focus-context";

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
  kind: "webpage" | "presentation" | "document" | "reasoning" | "timeline";
  filePath: string;
  fileName: string;
  scopeLabel: string;
  placeholder: string;
  slideIndex?: number;
  totalSlides?: number;
  slideTitle?: string;
  outline?: string;
  timelineScope?: LoomTimelineDetailScope;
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
  waitingForReply = false,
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
  canvasCardFocusActive = false,
  canvasCardFocusResetKey,
  activeCanvasProject,
  onImportFigma,
  onStopTeaching,
  teachBusy = false,
  loomAgentId,
  onOpenLibrary,
  onOpenWorkflows,
  onOpenSchedule,
  onOpenInspiration,
  canvasDetailScope,
  workflowScope,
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
  waitingForReply?: boolean;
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
  /** Subscribe to live canvas selection locally so SpaceShell never re-renders on card clicks. */
  canvasCardFocusActive?: boolean | undefined;
  canvasCardFocusResetKey?: string | undefined;
  activeCanvasProject?: { id: string; title: string } | null | undefined;
  onImportFigma?: () => void;
  onStopTeaching?: () => void;
  teachBusy?: boolean;
  loomAgentId?: string | undefined;
  onOpenLibrary?: (() => void) | undefined;
  onOpenWorkflows?: (() => void) | undefined;
  onOpenSchedule?: (() => void) | undefined;
  onOpenInspiration?: (() => void) | undefined;
  canvasDetailScope?: CanvasDetailComposerScope | null;
  /** Workflow-editor dedicated mode: focuses composer strictly on the active workflow canvas. */
  workflowScope?: WorkflowComposerScope | null;
  /** Compact embedded styling (used by the floating Agent Dock popover). */
  embedded?: boolean;
}) {
  const { t, i18n } = useLingui();
  const loomCommands = useMemo(
    () =>
      workflowScope
        ? getWorkflowSlashCommands((d) => i18n._(d))
        : getLoomSlashCommands((d) => i18n._(d)),
    [i18n, workflowScope],
  );
  const scopedMentionTargets = useMemo(() => {
    if (!workflowScope || !mentionTargets) return mentionTargets;
    return mentionTargets.filter((target) => target.kind !== "canvas_card");
  }, [mentionTargets, workflowScope]);
  const [designSystemPickerOpen, setDesignSystemPickerOpen] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [stagedContexts, setStagedContexts] = useState<
    Array<{ id: string; kind: "canvas" | "figma"; label: string; hiddenContext: string }>
  >([]);
  const stagedContextSeqRef = useRef(0);
  const [sendingNow, setSendingNow] = useState(false);
  const [liveCanvasCards, setLiveCanvasCards] = useState<FocusedCanvasCard[]>([]);
  const [dismissedCanvasCardIds, setDismissedCanvasCardIds] = useState<string[]>([]);
  const prevSelectedCardKeyRef = useRef("");

  useEffect(() => {
    if (focusedCanvasCards !== undefined) return;
    return onLoomCanvasEvent("loom:canvas-selection-changed", (detail) => {
      const nextCards = parseFocusedCanvasCards(detail?.selectedNodes);
      const idsKey = nextCards.map((c) => c.id).join(",");
      if (idsKey !== prevSelectedCardKeyRef.current) {
        prevSelectedCardKeyRef.current = idsKey;
        setDismissedCanvasCardIds((prev) => (prev.length === 0 ? prev : []));
      }
      setLiveCanvasCards((prev) => {
        if (
          prev.length === nextCards.length &&
          prev.every(
            (card, idx) =>
              card.id === nextCards[idx]?.id &&
              card.title === nextCards[idx]?.title &&
              card.kind === nextCards[idx]?.kind &&
              card.browserUrl === nextCards[idx]?.browserUrl &&
              card.filePath === nextCards[idx]?.filePath &&
              card.previewUrl === nextCards[idx]?.previewUrl,
          )
        ) {
          return prev;
        }
        return nextCards;
      });
    });
  }, [focusedCanvasCards]);

  useEffect(() => {
    if (focusedCanvasCards !== undefined) return;
    prevSelectedCardKeyRef.current = "";
    setLiveCanvasCards((prev) => (prev.length === 0 ? prev : []));
    setDismissedCanvasCardIds((prev) => (prev.length === 0 ? prev : []));
  }, [canvasCardFocusResetKey, focusedCanvasCards]);

  const effectiveFocusedCanvasCards = useMemo(() => {
    if (focusedCanvasCards !== undefined) return focusedCanvasCards;
    if (!canvasCardFocusActive || liveCanvasCards.length === 0) return [];
    if (dismissedCanvasCardIds.length === 0) return liveCanvasCards;
    return liveCanvasCards.filter((card) => !dismissedCanvasCardIds.includes(card.id));
  }, [canvasCardFocusActive, dismissedCanvasCardIds, focusedCanvasCards, liveCanvasCards]);

  const dismissLocalCanvasCard = useCallback((id: string) => {
    setDismissedCanvasCardIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);

  const effectiveDismissFocusedCanvasCard = onDismissFocusedCanvasCard ?? dismissLocalCanvasCard;
  const chatKey = inGroup ? `group:${groupId}` : `bot:${active?.id}`;
  const queueTarget = useMemo<SharedQueueTarget | null>(() => {
    if (inGroup && groupId) return { groupId };
    if (active?.id) return { botId: active.id };
    return null;
  }, [active?.id, groupId, inGroup]);
  const sharedQueueSnapshot = useComposerQueue(chatKey);
  const {
    items: queuedMessages,
    paused: queuePaused,
    activeRunUserId: snapshotActiveRunUserId,
    canManageAll: queueCanManageAll = false,
  } = sharedQueueSnapshot;
  const activeRunUserId = activeSnapshot?.run?.userId ?? snapshotActiveRunUserId ?? null;
  const stopBlockedByOther = Boolean(
    running && activeRunUserId && meId && activeRunUserId !== meId && !queueCanManageAll,
  );
  const queueBusyRef = useRef(false);
  const chatKeyRef = useRef(chatKey);
  chatKeyRef.current = chatKey;
  useEffect(() => {
    setDraftText("");
    setStagedContexts([]);
  }, [chatKey]);

  const syncSharedQueue = useCallback(async () => {
    if (!queueTarget) return;
    const targetChatKey = chatKey;
    try {
      const next = await fetchSharedComposerQueue(queueTarget);
      if (chatKeyRef.current === targetChatKey) {
        replaceComposerQueueSnapshot(targetChatKey, next);
      }
    } catch {
      // Initial or background sync fails gracefully in offline/test contexts.
    }
  }, [chatKey, queueTarget]);

  useEffect(() => {
    void syncSharedQueue();
    return subscribeComposerQueueChanged(() => {
      void syncSharedQueue();
    });
  }, [syncSharedQueue]);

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
        id: `${detail.id}:${++stagedContextSeqRef.current}`,
        kind: detail.kind === "figma" ? ("figma" as const) : ("canvas" as const),
        label: detail.label,
        hiddenContext: detail.hiddenContext,
      };
      setStagedContexts((prev) => [...prev, nextItem]);
      if (detail.suggestedInput) {
        const input = document.querySelector<HTMLElement & { value?: string }>(
          '[data-testid="composer-bar"] [data-composer-input="true"], [data-testid="composer-bar"] textarea[name="chat-message"]',
        );
        if (input && !(input.value ?? "").trim()) {
          if (input instanceof HTMLTextAreaElement) {
            const setter = Object.getOwnPropertyDescriptor(
              window.HTMLTextAreaElement.prototype,
              "value",
            )?.set;
            if (setter) setter.call(input, detail.suggestedInput);
            else input.value = detail.suggestedInput;
          } else {
            input.value = detail.suggestedInput;
          }
          input.dispatchEvent(new Event("input", { bubbles: true }));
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
    if (workflowScope) {
      if (workflowScope.selectedNode) {
        const nodeLabel = formatWorkflowNodeChipLabel(workflowScope.selectedNode, (d) => i18n._(d));
        chips.push({
          id: `focus-workflow-node:${workflowScope.selectedNode.id}`,
          label: nodeLabel,
          variant: "focus",
          testId: "focused-workflow-node-chip",
          icon: <Waypoints size={12} className="shrink-0 text-muted-foreground" />,
          removeLabel: t`Unfocus ${workflowScope.selectedNode.title}`,
          onRemove: workflowScope.onClearSelectedNode,
        });
      }
    } else if (canvasDetailScope) {
      // Detail views already surface the active artifact in the header breadcrumb and chat title;
      // only render removable local selection chips in the composer tray.
      for (const sel of canvasDetailScope.selections) {
        chips.push({
          id: `sel:${sel.path}`,
          label: sel.chipLabel,
          icon: <Sparkles size={12} className="shrink-0 text-muted-foreground" />,
          removeLabel: t`Remove ${sel.chipLabel}`,
          onRemove: () => canvasDetailScope.onRemoveSelection(sel.path),
        });
      }
    } else if (effectiveFocusedCanvasCards.length > 0) {
      const previewByCardId = new Map<string, string>();
      for (const target of mentionTargets ?? []) {
        if (target.kind === "canvas_card" && target.previewUrl) {
          previewByCardId.set(target.id, target.previewUrl);
        }
      }
      const effectiveAgentId =
        loomAgentId || active?.id || (groupId ? `group-${groupId}` : undefined);
      for (const card of effectiveFocusedCanvasCards) {
        const isImageCard = card.kind === "image" || card.kind === "imageAsset";
        const rawPreview = card.previewUrl ?? previewByCardId.get(card.id);
        const previewUrl =
          rawPreview && effectiveAgentId
            ? encodeLoomAgentFileUrl(effectiveAgentId, rawPreview)
            : rawPreview && !rawPreview.startsWith("loom-file://")
              ? rawPreview
              : isImageCard && card.filePath && effectiveAgentId
                ? encodeLoomAgentFileUrl(effectiveAgentId, card.filePath)
                : undefined;
        chips.push({
          id: `focus-card:${card.id}`,
          label: formatFocusedCardTitle(card),
          variant: "focus",
          testId: "focused-card-chip",
          icon: <CanvasCardKindIcon kind={card.kind} size={14} />,
          previewUrl,
          removeLabel: t`Unfocus ${card.title}`,
          onRemove: effectiveDismissFocusedCanvasCard
            ? () => effectiveDismissFocusedCanvasCard(card.id)
            : undefined,
        });
      }
    }
    return chips.length > 0 ? chips : undefined;
  }, [
    active?.id,
    canvasDetailScope,
    effectiveDismissFocusedCanvasCard,
    effectiveFocusedCanvasCards,
    groupId,
    i18n,
    loomAgentId,
    mentionTargets,
    t,
    workflowScope,
  ]);

  const inlineReferenceChips = useMemo(() => {
    if (stagedContexts.length === 0) return undefined;
    return stagedContexts.map((ctx) => ({
      id: `staged:${ctx.id}`,
      label: ctx.label,
      testId: "staged-reference-chip",
      icon: <Layers size={12} className="shrink-0 text-muted-foreground" />,
      removeLabel: t`Remove reference ${ctx.label}`,
      onRemove: () => setStagedContexts((prev) => prev.filter((item) => item.id !== ctx.id)),
    }));
  }, [stagedContexts, t]);
  const applySharedQueueSnapshot = useCallback(
    (snapshot: Awaited<ReturnType<typeof fetchSharedComposerQueue>>) => {
      replaceComposerQueueSnapshot(chatKey, snapshot);
    },
    [chatKey],
  );

  const handleStopWithQueue = useCallback(async () => {
    if (queueTarget && queuedMessages.length > 0) {
      try {
        const next = await setSharedComposerQueuePaused(queueTarget, true);
        applySharedQueueSnapshot(next);
      } catch {
        // Proceeding with stopping the run remains primary.
      }
    }
    await composer.stopRun();
  }, [applySharedQueueSnapshot, composer, queueTarget, queuedMessages.length]);

  const handleSendQueuedNow = useCallback(
    async (id: string) => {
      if (!queueTarget || queueBusyRef.current || composer.sending) return;
      queueBusyRef.current = true;
      setSendingNow(true);
      try {
        const next = await sendNowSharedComposerMessage(queueTarget, id);
        applySharedQueueSnapshot(next);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t`Could not send queued message`);
      } finally {
        queueBusyRef.current = false;
        setSendingNow(false);
      }
    },
    [applySharedQueueSnapshot, composer.sending, queueTarget, t],
  );

  const handleUpdateQueuedText = useCallback(
    async (id: string, nextText: string) => {
      if (!queueTarget) return;
      try {
        const next = await updateSharedComposerMessageText(queueTarget, id, nextText);
        applySharedQueueSnapshot(next);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t`Could not update queued message`);
      }
    },
    [applySharedQueueSnapshot, queueTarget, t],
  );

  const handleReorderQueued = useCallback(
    async (fromId: string, toId: string) => {
      if (!queueTarget) return;
      try {
        const next = await reorderSharedComposerQueue(queueTarget, fromId, toId);
        applySharedQueueSnapshot(next);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t`Could not reorder queued messages`);
      }
    },
    [applySharedQueueSnapshot, queueTarget, t],
  );

  const handleRemoveQueued = useCallback(
    async (id: string) => {
      if (!queueTarget) return;
      try {
        const next = await removeSharedComposerMessage(queueTarget, id);
        applySharedQueueSnapshot(next);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : t`Could not remove queued message`);
      }
    },
    [applySharedQueueSnapshot, queueTarget, t],
  );

  const handleResumeQueue = useCallback(async () => {
    if (!queueTarget) return;
    try {
      const next = await setSharedComposerQueuePaused(queueTarget, false);
      applySharedQueueSnapshot(next);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Could not resume queue`);
    }
  }, [applySharedQueueSnapshot, queueTarget, t]);

  const handleClearQueue = useCallback(async () => {
    if (!queueTarget) return;
    try {
      const next = await clearSharedComposerQueue(queueTarget, "mine");
      applySharedQueueSnapshot(next);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Could not clear queue`);
    }
  }, [applySharedQueueSnapshot, queueTarget, t]);

  if (!active && !activeGroup) return null;

  const enqueuePreparedMessage = async (input: {
    displayText: string;
    payloadText: string;
    mentions: Parameters<ComposerProps["onSend"]>[1];
    clientNonce: string;
    imageHandling?: "file";
    tags: readonly UserMessageContextTag[];
  }): Promise<boolean> => {
    if (!queueTarget) return false;
    const files = composer.activePendingAttachments.map((attachment) => attachment.file);
    const contextLabels = Array.from(new Set(input.tags.map((tag) => tag.label).filter(Boolean)));
    const plan = resolveComposerSendPlan({
      text: input.displayText,
      mentions: input.mentions,
      hasAttachments: files.length > 0,
    });
    try {
      const artifactIds = files.length
        ? await composer.uploadPendingAttachments(input.clientNonce)
        : [];
      const next = await enqueueSharedComposerMessage({
        ...queueTarget,
        displayText:
          input.displayText || (files.length > 0 ? t`[${files.length} attachments]` : ""),
        payloadText: input.payloadText,
        mentions: plan.mentionPayload,
        clientNonce: input.clientNonce,
        ...(input.imageHandling ? { imageHandling: input.imageHandling } : {}),
        contextLabels,
        artifactIds,
        fileNames: files.map((file) => file.name),
        ...(composer.replyTarget?.id ? { replyToMessageId: composer.replyTarget.id } : {}),
        ...(composer.replyQuote ? { replyQuote: composer.replyQuote } : {}),
      });
      applySharedQueueSnapshot(next);
      const threadKey = inGroup ? groupId : active?.id;
      if (files.length > 0 && threadKey) {
        composer.discardThreadAttachments(threadKey);
      }
      if (canvasDetailScope) {
        canvasDetailScope.onClearSelections();
      }
      if (stagedContexts.length > 0) setStagedContexts([]);
      composer.clearReply();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Could not add message to queue`);
      return false;
    }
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
    const designSystemMarkdowns = new Map<
      string,
      { readonly name: string; readonly markdown: string }
    >();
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

    const seenStagedLabels = new Set<string>();
    const dedupedStagedTags: UserMessageContextTag[] = [];
    for (const ctx of stagedContexts) {
      const key = `${ctx.kind}:${ctx.label}`;
      if (seenStagedLabels.has(key)) continue;
      seenStagedLabels.add(key);
      dedupedStagedTags.push({ kind: ctx.kind, label: ctx.label });
    }
    const extraStagedTags: UserMessageContextTag[] = [...dedupedStagedTags, ...mentionContextTags];
    const extraStagedHidden = [
      ...Array.from(new Set(stagedContexts.map((ctx) => ctx.hiddenContext).filter(Boolean))),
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
          : canvasDetailScope.kind === "document"
            ? [
                `[Active Document Detail: "${canvasDetailScope.fileName}" (path: ${canvasDetailScope.filePath})]`,
                `The user is currently viewing/editing this document inside the Document Detail editor. Read the latest file content with \`loom_canvas_query(action="read_file", path="${canvasDetailScope.filePath}")\` first if needed. For any targeted edit, revision, polish, or addition, prefer \`loom_doc(action="patch", file_path="${canvasDetailScope.filePath}", find=..., replace=...|patches=[...]|append_text=...)\` so untouched paragraphs stay 100% verbatim and the open editor highlights clean inline diff hunks automatically; only rewrite the whole file if the user explicitly asks to rewrite or translate the entire document. Reply concisely with what changed.`,
                ...(canvasDetailScope.selections.length > 0
                  ? [
                      "",
                      'Focused excerpt(s) referenced by the user (pass the relevant snippet as `selected_excerpt` or `find` in `loom_doc(action="patch")` so only this portion is edited):',
                      ...canvasDetailScope.selections.map(
                        (sel, idx) => `${idx + 1}. ${sel.label}:\n"""\n${sel.text}\n"""`,
                      ),
                    ]
                  : []),
                "",
                trimmed,
              ].join("\n")
            : canvasDetailScope.kind === "timeline"
              ? buildTimelineScopedPrompt({
                  filePath: canvasDetailScope.filePath,
                  fileName: canvasDetailScope.fileName,
                  userPrompt: trimmed,
                  ...(canvasDetailScope.timelineScope
                    ? { scope: canvasDetailScope.timelineScope }
                    : {}),
                })
              : canvasDetailScope.kind === "reasoning"
                ? [
                    `[Active Whiteboard Detail: "${canvasDetailScope.fileName}" (path: ${canvasDetailScope.filePath})]`,
                    "The user is currently viewing/editing this interactive whiteboard (`loom-whiteboard-v3`) inside the Whiteboard Detail editor. Any available toolset (search, library, design systems, image generation, files, skills, MCP) may be used as needed.",
                    `When the user asks to inspect, draw, expand, reorganize, or edit this whiteboard, use \`loom_whiteboard\` targeting \`file_path: "${canvasDetailScope.filePath}"\`. Use \`action: "draw"\` with \`diagram: { type: "architecture" | "flow" | "tree", direction: "LR" | "TD", title, groups?, nodes?, edges?, root? }\` (or \`diagram_type: "matrix" | "timeline"\` / \`mermaid\`) in ONE single call (\`replace_board: true\` when redrawing, \`false\` when appending). Use \`action: "edit"\` for surgical element updates/deletes, standalone notes/images, or incremental mind map branch edits (\`append_to_topic\` / \`update_topic\` / \`delete_topic\` / \`add_summary\`). NEVER pass manual x/y coordinates, and do NOT loop on \`inspect\` / \`edit\` after layout succeeds. The open whiteboard hot-reloads automatically; reply concisely.`,
                    ...(canvasDetailScope.selections.length > 0
                      ? [
                          "",
                          "Focused whiteboard selection(s) referenced by the user (prioritize these node(s)/branch(es) when responding or editing):",
                          ...canvasDetailScope.selections.map(
                            (sel, idx) => `${idx + 1}. ${sel.label}:\n"""\n${sel.text}\n"""`,
                          ),
                        ]
                      : []),
                    "",
                    trimmed,
                  ].join("\n")
                : buildPresentationScopedPrompt({
                    filePath: canvasDetailScope.filePath,
                    fileName: canvasDetailScope.fileName,
                    slideIndex: canvasDetailScope.slideIndex ?? 0,
                    totalSlides: canvasDetailScope.totalSlides ?? 1,
                    ...(canvasDetailScope.slideTitle
                      ? { slideTitle: canvasDetailScope.slideTitle }
                      : {}),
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
        ...extraStagedTags,
      ];
      const detailHiddenParts = [extraStagedHidden, scopedPrompt].filter(Boolean);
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
        if (stagedContexts.length > 0) setStagedContexts([]);
      }
      return accepted;
    }

    const alreadyWrapped = trimmed.includes(DESIGNPOD_HIDDEN_CONTEXT_START);
    const hasFocusPrefix = trimmed.startsWith("[当前聚焦项目：");
    const focusedCardsCtx =
      !workflowScope && !canvasDetailScope && effectiveFocusedCanvasCards.length > 0
        ? buildFocusedCanvasCardsContext(effectiveFocusedCanvasCards)
        : { tags: [], hiddenContext: "" };
    const hasPayload =
      Boolean(trimmed) ||
      Boolean(extraStagedHidden) ||
      composer.activePendingAttachments.length > 0;
    const workflowScopeHidden =
      workflowScope && hasPayload ? buildWorkflowScopeContext(workflowScope) : "";
    const workflowTags: UserMessageContextTag[] =
      workflowScope && hasPayload
        ? [
            ...(workflowScope.workflow
              ? [{ kind: "scope" as const, label: workflowScope.workflow.name }]
              : []),
            ...(workflowScope.selectedNode
              ? [
                  {
                    kind: "focus" as const,
                    label: formatWorkflowNodeChipLabel(workflowScope.selectedNode, (d) =>
                      i18n._(d),
                    ),
                  },
                ]
              : []),
          ]
        : [];
    const silentProjectHidden =
      !workflowScope && !focusedLoomProject && activeCanvasProject && hasPayload && !hasFocusPrefix
        ? buildSilentCanvasProjectContext(activeCanvasProject)
        : "";
    const tags: UserMessageContextTag[] = [
      ...workflowTags,
      ...(!workflowScope && focusedLoomProject && hasPayload && !hasFocusPrefix
        ? [{ kind: "focus" as const, label: focusedLoomProject.title }]
        : []),
      ...(hasPayload ? focusedCardsCtx.tags : []),
      ...extraStagedTags,
    ];
    const hiddenParts = [
      ...(workflowScopeHidden ? [workflowScopeHidden] : []),
      ...(!workflowScope && focusedLoomProject && hasPayload && !hasFocusPrefix
        ? [`[当前聚焦项目：${focusedLoomProject.title} (project_id: ${focusedLoomProject.id})]`]
        : []),
      ...(silentProjectHidden ? [silentProjectHidden] : []),
      ...(hasPayload && focusedCardsCtx.hiddenContext ? [focusedCardsCtx.hiddenContext] : []),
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
      if (stagedContexts.length > 0) setStagedContexts([]);
    }
    return accepted;
  };
  return (
    // Let messages continue behind the composer's rounded top corners.
    <div
      className={embedded ? "relative z-30 shrink-0" : "pointer-events-none relative z-30 -mt-7"}
    >
      <div className="pointer-events-none absolute inset-x-0 bottom-full mb-1.5 flex flex-col gap-1.5">
        {recordingSkill ? (
          <div className={`pointer-events-none flex justify-start ${TRANSCRIPT_CONTENT_PADDING}`}>
            <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-white/80 bg-card/95 px-3 py-1.5 text-label font-medium text-foreground shadow-[0_2px_10px_rgba(20,21,24,0.06)] backdrop-blur-md dark:border-border">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 animate-pulse rounded-full bg-destructive"
              />
              <span>{t`Recording tutorial task (stop to continue chatting)`}</span>
              {onStopTeaching ? (
                <button
                  type="button"
                  disabled={teachBusy}
                  onClick={onStopTeaching}
                  className="rounded-full bg-primary px-3 py-0.5 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-50"
                >
                  {t`Stop recording`}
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
        telemetrySlot={
          inGroup && groupId ? (
            <ComposerTelemetryPopover target={{ groupId }} disabled={recordingSkill} />
          ) : active ? (
            <ComposerTelemetryPopover target={{ botId: active.id }} disabled={recordingSkill} />
          ) : undefined
        }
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
        waitingForReply={waitingForReply}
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
        stopDisabled={stopBlockedByOther}
        stopTooltip={stopBlockedByOther ? t`Another member's task is running` : undefined}
        queueOnRunning={true}
        queueSlot={
          <ComposerQueueTray
            items={queuedMessages}
            paused={queuePaused}
            running={running}
            busy={sendingNow || composer.sending}
            meId={meId}
            canManageAll={queueCanManageAll}
            activeRunUserId={activeRunUserId}
            onSendNow={(id) => void handleSendQueuedNow(id)}
            onUpdateText={(id, nextText) => void handleUpdateQueuedText(id, nextText)}
            onReorder={(fromId, toId) => void handleReorderQueued(fromId, toId)}
            onRemove={(id) => void handleRemoveQueued(id)}
            onResume={() => void handleResumeQueue()}
            onClear={() => void handleClearQueue()}
          />
        }
        onPickDesignSystem={workflowScope ? undefined : () => setDesignSystemPickerOpen(true)}
        onImportFigma={workflowScope ? undefined : onImportFigma}
        placeholderOverride={
          workflowScope
            ? workflowScope.selectedNode
              ? t`Adjust "${workflowScope.selectedNode.title}", or type / for workflow actions…`
              : t`Create a workflow, explore capabilities, or optimize steps (type / for commands)…`
            : canvasDetailScope?.placeholder
        }
        contextChips={detailContextChips}
        inlineContextChips={inlineReferenceChips}
        focusedProject={workflowScope ? null : focusedLoomProject}
        onDismissFocusedProject={workflowScope ? undefined : onDismissFocusedLoomProject}
        phoneCallsEnabled={workflowScope ? false : phoneCallsEnabled}
        dictationTranscribe={dictationTranscribe}
        artifactTarget={artifactTarget}
        replyTarget={replyTarget}
        replyQuote={composer.replyQuote}
        replyTargetName={replyTargetName}
        onClearReply={composer.clearReply}
        mentionTargets={scopedMentionTargets}
        agentSkills={workflowScope ? [] : agentSkills}
        loomCommands={loomCommands}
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
              id: `design-system:${asset.id}:${++stagedContextSeqRef.current}`,
              kind: "canvas" as const,
              label: t`Design System · ${asset.name}`,
              hiddenContext: `[引用设计规范：${asset.name}（id: ${asset.id}）]\n请严格遵循以下 DESIGN.md 中的配色、字体、圆角与材质工艺规范：\n\`\`\`markdown\n${clippedMd}\n\`\`\``,
            };
            setStagedContexts((prev) => [...prev, nextItem]);
            requestAnimationFrame(() => {
              const input = document.querySelector<HTMLElement>(
                '[data-testid="composer-bar"] [data-composer-input="true"], [data-testid="composer-bar"] textarea[name="chat-message"]',
              );
              input?.focus();
            });
          } catch (err) {
            toast.error(
              err instanceof Error ? err.message : t`Failed to load design system details`,
            );
          }
        }}
      />
    </div>
  );
}
