import type { CanvasCardRef } from "@designpod/chat-ui/web";
import { ChatMarkdown, LinkifiedText, withBlockMentions } from "@designpod/chat-ui/web";
import type {
  BotAvatarSet,
  ComputerReleaseReason,
  LoginFieldInput,
  MessageAuthor,
  MessageBlock,
  MessageReaction,
  ThreadMessage,
} from "@designpod/contracts";
import { consecutiveImageRun } from "@designpod/contracts";
import type { ChildBotBlock, PeerExchange } from "@designpod/core";
import {
  isPeerReceiptBlocks,
  isToolActivityBlock,
  messageAuthorName,
  otherAuthor,
} from "@designpod/core";
import { BotAvatar, cn, resolvePersonaColorDef } from "@designpod/ui-web";
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowRight, Check, User as UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { memo, useCallback, useMemo } from "react";
import { CollaborationMarker } from "../../../components/ai/CollaborationMarker";
import { BuiCard } from "../../../components/ai/primitives";
import { ComputerCard } from "../../../components/computers/ComputerCard";
import { ArtifactFileCard } from "../../../components/messages/ArtifactFileCard";
import { AskCard } from "../../../components/messages/AskCard";
import type { ChatEntityKind } from "../../../components/messages/ChatEntityPill";
import { ChatEntityPill, entityPrefixLabel } from "../../../components/messages/ChatEntityPill";
import { CloudAgentCard } from "../../../components/messages/CloudAgentCard";
import {
  deriveExecutionReceipts,
  ExecutionReceiptStrip,
} from "../../../components/messages/ExecutionReceiptStrip";
import { LoomCanvasCardInlinePreview } from "../../../components/messages/LoomCanvasCardInlinePreview";
import { McpAppCard } from "../../../components/messages/McpAppCard";
import { OutgoingDraftCard } from "../../../components/messages/OutgoingDraftCard";
import { SubagentCard } from "../../../components/messages/SubagentCard";
import {
  countFailedSteps,
  LIVE_TOOL_STEP_WINDOW,
  StandaloneToolActivity,
  ToolActivityDisclosure,
  ToolOnlyNarration,
  ToolSteps,
} from "../../../components/messages/ToolActivityDisclosure";
import { ToolQuestionCard } from "../../../components/messages/ToolQuestionCard";
import { WorkflowApprovalMessageCard } from "../../../components/messages/WorkflowApprovalMessageCard";
import { WorkflowResultMessageCard } from "../../../components/messages/WorkflowResultMessageCard";
import { WorkflowSummaryMessageCard } from "../../../components/messages/WorkflowSummaryMessageCard";
import { PageBlockCard } from "../../../components/pages/PageBlockCard";
import { SkillDraftCard } from "../../../components/teach/SkillDraftCard";
import {
  isToolOnlyNarration,
  renderableMessageBlocks,
  shouldRenderToolCard,
  toolStepCount,
} from "../../../lib/chat/tool-activity-view";
import { messageProviderLabel } from "../../../lib/integrations/messaging";
import type { UserMessageContextTagKind } from "../../../lib/loom/chat-message-display";
import {
  parseInlineUserMentions,
  parseUserMessageDisplay,
} from "../../../lib/loom/chat-message-display";
import { useLoomCanvasContext, useSendToCanvas } from "../../../lib/loom/loom-canvas-navigation";
import type { ArtifactTarget } from "../../../lib/pages/artifact-open";
import type { PageBlock } from "../../../lib/pages/page-cards";
import { useOpenPage } from "../../../lib/pages/pages";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import type { ImportSetupTarget } from "../bots/import-setup-card";
import { ImportSetupCard } from "../bots/import-setup-card";
import { ReplyLine } from "./chat-context";
import { FALLBACK_BOT_COLOR, previewMessageText } from "./chat-shared";
import type { GalleryImage } from "./image-gallery";
import { MessageImageRow } from "./image-gallery";
import {
  AppConnectCard,
  ArtifactImage,
  ChartBlockView,
  ChoiceCard,
  McpApprovalCard,
} from "./message-cards";
import { MessageHoverActions } from "./message-hover-actions";
import { RoutineEventRow } from "./routine-event-row";
import { UserAuthorBadge } from "./user-author-badge";

export const MessageView = memo(function MessageView({
  artifactTarget,
  canAnswer,
  separateAnswers,
  canDismiss,
  message,
  meId,
  viewer,
  showOwnAuthor = false,
  mentions,
  pages,
  isPageSuperseded,
  onAnswer,
  onOpenBot,
  onOpenPeerMessages,
  peerExchange,
  hideSenderLabel,
  speakerName,
  memberName,
  peerBot,
  replyParent,
  onJumpToMessage,
  onRefresh,
  onBotChanged,
  onAddRoutine,
  voiceReady,
  speaking,
  callHoldsSpeaker,
  onSpeak,
  onOpenComputer,
  onReleaseComputer,
  onOpenImportSetup,
  onOpenAgentImport,
  rpc,
  showToolActivity,
  onReply,
  onMarkUnread,
  markedUnread = false,
  onReact,
  compactWorkflowReceipt = false,
  onInspectSubagent,
}: {
  artifactTarget: ArtifactTarget;
  canAnswer: boolean;
  separateAnswers?: ReadonlySet<MessageBlock>;
  canDismiss: boolean;
  message: ThreadMessage;
  /** The signed-in person; anyone else's message is named and set apart. */
  meId?: string;
  /** Signed-in viewer profile used to label own messages when `showOwnAuthor` is enabled. */
  viewer?: MessageAuthor;
  /** Show sender name and avatar on the signed-in viewer's own user messages as well. */
  showOwnAuthor?: boolean;
  /** Bots this reply announces, named inline in its text. */
  mentions?: readonly ChildBotBlock[];
  /** Pages saved just before this reply, drawn under its text. */
  pages?: readonly PageBlock[];
  /** Whether a later card in the chat shows the same page. */
  isPageSuperseded?: (messageId: string, block: PageBlock) => boolean;
  onAnswer: (
    message: ThreadMessage,
    text: string,
    fields?: LoginFieldInput[],
    dismiss?: boolean,
    remember?: false,
  ) => Promise<void>;
  onOpenBot: (botId: string) => void;
  onOpenPeerMessages: (peer: { peerBotId: string; peerBotName: string }) => void;
  /** The adjacent receipts represented by this peer line. */
  peerExchange?: PeerExchange;
  hideSenderLabel?: boolean;
  speakerName?: string;
  memberName?: (botId: string | undefined) => string | undefined;
  peerBot: (
    botId: string,
  ) => { name?: string; color: string; status?: string; avatarSet?: BotAvatarSet } | undefined;
  replyParent?: ThreadMessage;
  onJumpToMessage?: (messageId: string) => void;
  onRefresh: () => Promise<void>;
  onBotChanged: () => Promise<void>;
  onAddRoutine: (name: string, prompt: string) => void;
  voiceReady: boolean;
  speaking: boolean;
  /** An active call owns the speaker, so new reads wait until it ends. */
  callHoldsSpeaker: boolean;
  onSpeak: (message: ThreadMessage) => void;
  onOpenComputer: (botId?: string, takeControl?: boolean) => void;
  onReleaseComputer: (
    botId: string,
    runId: string | undefined,
    reason: ComputerReleaseReason,
  ) => Promise<void>;
  /** Opens where an imported item's setup is finished. */
  onOpenImportSetup?: (target: ImportSetupTarget) => void;
  /** Opens the agent import, for the option a first bot's opening question offers. */
  onOpenAgentImport?: () => void;
  rpc: ReturnType<typeof createSpaceRpc>;
  showToolActivity: boolean;
  onReply: (message: ThreadMessage) => void;
  onMarkUnread: (message: ThreadMessage) => void;
  markedUnread?: boolean;
  onReact: (message: ThreadMessage, reaction: MessageReaction) => Promise<void>;
  /** True inside the Workflows editor dock where the left canvas already displays the full graph. */
  compactWorkflowReceipt?: boolean;
  /** Opens the Muse-style detail modal for a subagent message. */
  onInspectSubagent?: (messageId: string) => void;
}) {
  const { t } = useLingui();
  const isNarration =
    message.role === "bot" &&
    message.blocks.length > 0 &&
    message.blocks.every(
      (block) => block.kind === "text" || block.kind === "progress" || block.kind === "steps",
    );
  const isLive = message.id.startsWith("progress:");
  const quoteMessageId = message.id.includes(":") ? undefined : message.id;

  // Only what is drawn names the mentioned bots; copy, quote, and speech keep the original text.
  const blocks = useMemo(
    () =>
      mentions?.length
        ? withBlockMentions(
            message.blocks,
            mentions.map((bot) => ({ id: bot.botId, name: bot.name })),
          )
        : message.blocks,
    [message.blocks, mentions],
  );
  const openPage = useOpenPage();
  const { agentId: loomAgentId, onOpenCanvasCard: openCanvasCard } = useLoomCanvasContext();
  const sendToCanvas = useSendToCanvas();
  const renderCanvasCard = useMemo(
    () =>
      loomAgentId && openCanvasCard
        ? (cardRef: CanvasCardRef, label: ReactNode) => (
            <LoomCanvasCardInlinePreview cardRef={cardRef} label={label} />
          )
        : undefined,
    [loomAgentId, openCanvasCard],
  );
  const pageCards = pages?.length ? (
    <div className="mt-3 flex flex-col gap-3">
      {pages.map((page) => (
        <PageBlockCard
          key={`${page.pageId}:${page.version}`}
          block={page}
          updated={isPageSuperseded?.(message.id, page) ?? false}
        />
      ))}
    </div>
  ) : null;
  const visibleNarrationBlocks = renderableMessageBlocks(blocks, showToolActivity);
  const hasBotReceipts =
    message.role === "bot" && deriveExecutionReceipts(message.blocks, isLive).length > 0;
  const renderMention = useCallback(
    (id: string) => {
      const block = mentions?.find((bot) => bot.botId === id);
      return block ? (
        <BotMention
          block={block}
          avatarSet={peerBot(id)?.avatarSet}
          color={peerBot(id)?.color}
          onOpenBot={onOpenBot}
        />
      ) : undefined;
    },
    [mentions, onOpenBot, peerBot],
  );
  const author = message.role === "user" ? otherAuthor(message.author, meId) : undefined;
  const ownAuthor =
    message.role === "user" && !author && showOwnAuthor
      ? (message.author ?? (meId && viewer?.id === meId ? viewer : undefined))
      : undefined;
  const displayedUserAuthor = author ?? ownAuthor;
  const speakerBot = message.botId ? peerBot?.(message.botId) : undefined;
  const speakerColorDef = useMemo(
    () => resolvePersonaColorDef(message.botId ?? "bot", speakerBot?.color),
    [message.botId, speakerBot?.color],
  );
  const messageContext = (
    <>
      {hideSenderLabel ? null : speakerName ? (
        <div
          className="mb-1.5 flex items-center gap-2 text-body-sm font-semibold tracking-tight"
          dir="auto"
          style={{ color: speakerColorDef.hex }}
        >
          <BotAvatar
            color={speakerBot?.color ?? FALLBACK_BOT_COLOR}
            avatarSet={speakerBot?.avatarSet}
            identity={message.botId}
            size={22}
          />
          {speakerName}
        </div>
      ) : displayedUserAuthor ? (
        <UserAuthorBadge author={displayedUserAuthor} />
      ) : null}
      <ReplyLine
        target={artifactTarget}
        message={message}
        fallbackText={replyParent ? previewMessageText(replyParent) : undefined}
        author={messageAuthorName(
          {
            role: message.replyPreview?.role ?? replyParent?.role,
            botId: message.replyPreview?.botId ?? replyParent?.botId,
            author: message.replyPreview?.author ?? replyParent?.author,
          },
          meId,
          (botId) => (botId ? peerBot(botId)?.name : undefined) ?? memberName?.(botId),
          { you: t`You`, bot: t`Bot` },
        )}
        onJump={onJumpToMessage}
      />
    </>
  );
  // Anchored below the speaker and reply line so the rail centers on the bubble itself.
  // A message with text and attachments anchors it on its first text bubble.
  const textAnchorIndex = message.blocks.findIndex((block) => block.kind === "text");
  const canReadAloud =
    textAnchorIndex !== -1 || message.blocks.some((block) => block.kind === "feedback_receipt");
  const hoverAnchorIndex =
    textAnchorIndex === -1
      ? message.blocks.findIndex((block) => block.kind === "ask")
      : textAnchorIndex;
  const peerReceipt = isPeerReceiptBlocks(message.blocks);
  const hoverActions = peerReceipt ? null : (
    <MessageHoverActions
      message={message}
      side={message.role === "user" ? "start" : "end"}
      speakerName={speakerName ?? author?.name}
      onReply={onReply}
      onMarkUnread={onMarkUnread}
      markedUnread={markedUnread}
      onReact={onReact}
      speech={
        voiceReady && !isLive && canReadAloud && message.role !== "user"
          ? { speaking, disabled: callHoldsSpeaker && !speaking, onSpeak: () => onSpeak(message) }
          : undefined
      }
    />
  );
  if (isNarration) {
    if (visibleNarrationBlocks.length === 0 && !hasBotReceipts) return null;
    if (isToolOnlyNarration(message.blocks, showToolActivity)) {
      return (
        <>
          {messageContext}
          <div className="relative flex flex-col gap-1.5">
            {hasBotReceipts ? (
              <ExecutionReceiptStrip blocks={message.blocks} live={isLive} className="ps-1" />
            ) : null}
            <ToolOnlyNarration blocks={visibleNarrationBlocks} live={isLive} />
            {hoverActions}
          </div>
        </>
      );
    }
    return (
      <>
        {messageContext}
        <div className="relative w-fit max-w-full [@media(hover:none)]:w-full">
          <div className="flex w-fit max-w-full justify-start [@media(hover:none)]:w-full">
            <div
              data-testid="message-bot-bubble"
              className="max-w-full space-y-2.5 rounded-2xl bg-muted px-4 py-2.5 text-body-lg text-foreground"
              dir="auto"
            >
              {hasBotReceipts ? (
                <ExecutionReceiptStrip blocks={message.blocks} live={isLive} />
              ) : null}
              {visibleNarrationBlocks.map((block, i) => {
                if (block.kind === "steps") {
                  return (
                    <ToolActivityDisclosure
                      key={i}
                      live={isLive}
                      stepCount={toolStepCount(block.steps)}
                      failedCount={countFailedSteps(block.steps)}
                      durationMs={block.durationMs}
                    >
                      <ToolSteps
                        steps={block.steps}
                        currentIndex={isLive ? block.steps.length - 1 : undefined}
                        limit={isLive ? LIVE_TOOL_STEP_WINDOW : undefined}
                      />
                    </ToolActivityDisclosure>
                  );
                }
                if (block.kind === "text" || block.kind === "progress") {
                  return (
                    <div
                      key={i}
                      data-quote-message-id={block.kind === "text" ? quoteMessageId : undefined}
                    >
                      <ChatMarkdown
                        streaming={block.kind === "progress"}
                        renderMention={renderMention}
                        onOpenPage={openPage}
                        onOpenCanvasCard={openCanvasCard}
                        renderCanvasCard={renderCanvasCard}
                        onSendToCanvas={sendToCanvas}
                      >
                        {block.text}
                      </ChatMarkdown>
                    </div>
                  );
                }
                return null;
              })}
            </div>
          </div>
          {hoverActions}
        </div>
        {pageCards}
      </>
    );
  }
  return (
    <>
      {messageContext}
      <div
        className={cn(
          "relative flex flex-col gap-2",
          message.role === "user" && !peerReceipt && "items-end",
        )}
      >
        {hasBotReceipts ? <ExecutionReceiptStrip blocks={message.blocks} live={isLive} /> : null}
        {blocks.map((block, i) => {
          if (block.kind === "steps" && shouldRenderToolCard(block, showToolActivity)) {
            return (
              <StandaloneToolActivity
                key={i}
                live={isLive}
                steps={block.steps}
                stepCount={toolStepCount(block.steps)}
                durationMs={block.durationMs}
              />
            );
          }
          if (isToolActivityBlock(block)) return null;
          if (block.kind === "handoff") {
            const from = memberName?.(block.fromBotId) ?? t`bot`;
            const to = memberName?.(block.toBotId) ?? t`bot`;
            return (
              <div
                key={i}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-border/75 bg-muted/80 px-3.5 py-2 text-[13px] text-foreground dark:bg-muted/75"
              >
                <span className="font-medium">{from}</span>
                <ArrowRight
                  size={13}
                  strokeWidth={1.6}
                  className="shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="text-[12px] text-muted-foreground">{t`handoff`}</span>
                <ArrowRight
                  size={13}
                  strokeWidth={1.6}
                  className="shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="font-medium">{to}</span>
                {block.text ? (
                  <span className="truncate text-[12px] text-muted-foreground">{block.text}</span>
                ) : null}
              </div>
            );
          }
          if (block.kind === "bot_message_sent" || block.kind === "bot_message_received") {
            const sent = block.kind === "bot_message_sent";
            if (
              i !==
              blocks.findIndex(
                (b) => b.kind === "bot_message_sent" || b.kind === "bot_message_received",
              )
            )
              return null;
            const peer = peerExchange?.peerBotName ?? (sent ? block.toBotName : block.fromBotName);
            const peerBotId = sent ? block.toBotId : block.fromBotId;
            const count = peerExchange?.count ?? 1;
            const label =
              count > 1
                ? t`${plural(count, { one: `# message with ${peer}`, other: `# messages with ${peer}` })}`
                : sent
                  ? t`Messaged ${peer}`
                  : t`Message from ${peer}`;
            return (
              <CollaborationMarker
                key={i}
                peerName={peer}
                color={peerBot(peerBotId)?.color ?? FALLBACK_BOT_COLOR}
                avatarSet={peerBot(peerBotId)?.avatarSet}
                identity={peerBotId}
                label={label}
                onClick={() => onOpenPeerMessages({ peerBotId, peerBotName: peer })}
              />
            );
          }
          if (block.kind === "channel_message") {
            return (
              <div
                key={i}
                className="flex items-center justify-center gap-2 py-1 text-body text-muted-foreground"
              >
                <span className="shrink-0">
                  {messageProviderLabel(block.provider, block.transport)}
                </span>
                <span>
                  {block.fromLabel}: {block.text}
                </span>
              </div>
            );
          }
          if (block.kind === "routine_event") {
            return <RoutineEventRow key={i} block={block} botId={message.botId} rpc={rpc} />;
          }
          if (block.kind === "meta") {
            return (
              <div
                key={i}
                className="flex items-center justify-center gap-2 py-1 text-body text-muted-foreground"
              >
                <span className="text-warning">◷</span>
                <span>{block.text}</span>
              </div>
            );
          }
          if (block.kind === "progress") {
            return (
              <div
                key={i}
                className="flex w-fit max-w-full justify-start [@media(hover:none)]:w-full"
              >
                <div
                  data-testid="message-bot-bubble"
                  className="max-w-full rounded-2xl bg-muted px-4 py-2.5 text-body-lg text-foreground"
                  dir="auto"
                >
                  <ChatMarkdown
                    streaming
                    renderMention={renderMention}
                    onOpenPage={openPage}
                    onOpenCanvasCard={openCanvasCard}
                    renderCanvasCard={renderCanvasCard}
                    onSendToCanvas={sendToCanvas}
                  >
                    {block.text}
                  </ChatMarkdown>
                </div>
              </div>
            );
          }
          if (block.kind === "subagent") {
            const { botId } = message;
            // A saved running card is a background helper's; a live one belongs to this turn.
            const onStop = !message.id.startsWith("subagent:")
              ? "groupId" in artifactTarget
                ? () =>
                    rpc.threads.stopHelper({
                      groupId: artifactTarget.groupId,
                      messageId: message.id,
                    })
                : botId
                  ? () => rpc.threads.stopHelper({ botId, messageId: message.id })
                  : undefined
              : undefined;
            return (
              <SubagentCard
                key={i}
                messageId={message.id}
                block={block}
                onStop={onStop}
                onInspect={onInspectSubagent ? () => onInspectSubagent(message.id) : undefined}
              />
            );
          }
          if (block.kind === "child_bot") {
            return (
              <div key={i} className="flex items-center gap-1.5 text-body-lg">
                <BotMention
                  block={block}
                  color={peerBot(block.botId)?.color}
                  avatarSet={peerBot(block.botId)?.avatarSet}
                  onOpenBot={onOpenBot}
                />
                {block.status === "created" ? null : (
                  <span className="text-muted-foreground">
                    {block.status === "archived" ? <Trans>archived</Trans> : <Trans>deleted</Trans>}
                  </span>
                )}
              </div>
            );
          }
          if (block.kind === "choice") {
            const botId = "botId" in artifactTarget ? artifactTarget.botId : message.botId;
            if (!botId) return null;
            return <ChoiceCard key={i} botId={botId} block={block} onBotChanged={onBotChanged} />;
          }
          if (block.kind === "app_connect") {
            const botId = "botId" in artifactTarget ? artifactTarget.botId : message.botId;
            if (!botId) return null;
            return (
              <div key={i} className="flex justify-start">
                <AppConnectCard
                  botId={botId}
                  threadId={message.threadId}
                  messageId={message.id}
                  block={block}
                />
              </div>
            );
          }
          if (block.kind === "page") {
            return (
              <PageBlockCard
                key={i}
                block={block}
                updated={isPageSuperseded?.(message.id, block) ?? false}
              />
            );
          }
          if (block.kind === "chart") {
            return (
              <div key={i} className="flex justify-start">
                <ChartBlockView name={block.name} spec={block.spec} data={block.data} />
              </div>
            );
          }
          if (block.kind === "app") {
            return (
              <div key={i} className="flex justify-start">
                <McpAppCard block={block} target={artifactTarget} />
              </div>
            );
          }
          if (block.kind === "tool_question") {
            return (
              <div key={i} className="flex justify-start">
                <ToolQuestionCard
                  block={block}
                  messageId={message.id}
                  target={artifactTarget}
                  canAnswer={canAnswer}
                />
              </div>
            );
          }
          if (block.kind === "workflow_approval") {
            return (
              <div key={i} className="flex justify-start">
                <WorkflowApprovalMessageCard block={block} />
              </div>
            );
          }
          if (block.kind === "workflow_summary") {
            return (
              <div key={i} className="flex justify-start">
                <WorkflowSummaryMessageCard block={block} compact={compactWorkflowReceipt} />
              </div>
            );
          }
          if (block.kind === "workflow_result") {
            return (
              <div key={i} className="flex justify-start">
                <WorkflowResultMessageCard block={block} compact={compactWorkflowReceipt} />
              </div>
            );
          }
          if (block.kind === "feedback_receipt") {
            return (
              <BuiCard
                key={i}
                data-testid="feedback-receipt"
                className="grid min-w-0 gap-1.5 px-4 py-3"
              >
                <div className="font-medium text-label">
                  {block.reportKind === "bug" ? (
                    <Trans>Bug report sent</Trans>
                  ) : (
                    <Trans>Feedback sent</Trans>
                  )}
                </div>
                <p dir="auto" className="whitespace-pre-wrap wrap-anywhere text-body">
                  {block.description}
                </p>
                <div className="wrap-anywhere text-caption text-muted-foreground">
                  <Trans>Receipt {block.reportId}</Trans>
                </div>
              </BuiCard>
            );
          }
          if (block.kind === "import_setup") {
            return (
              <div key={i} className="flex justify-start">
                <ImportSetupCard
                  botId={"botId" in artifactTarget ? artifactTarget.botId : message.botId}
                  block={block}
                  onOpen={onOpenImportSetup}
                />
              </div>
            );
          }
          if (block.kind === "mcp_approval") {
            const botId = "botId" in artifactTarget ? artifactTarget.botId : message.botId;
            if (!botId) return null;
            return (
              <div key={i} className="flex justify-start">
                <McpApprovalCard
                  botId={botId}
                  threadId={message.threadId}
                  messageId={message.id}
                  block={block}
                />
              </div>
            );
          }
          if (block.kind === "image") {
            // A message's pictures sit in one row, so only the first of a run draws it.
            const run = consecutiveImageRun(blocks, i);
            if (!run) return null;
            const pictures: GalleryImage[] = run.map((next) => ({
              artifactId: next.artifactId,
              name: next.name,
              target: artifactTarget,
            }));
            return (
              <div
                key={i}
                className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
              >
                {pictures.length === 1 ? (
                  <ArtifactImage
                    target={artifactTarget}
                    artifactId={block.artifactId}
                    name={block.name}
                    role={message.role === "user" ? "user" : "bot"}
                  />
                ) : (
                  <MessageImageRow
                    images={pictures}
                    role={message.role === "user" ? "user" : "bot"}
                  />
                )}
              </div>
            );
          }
          if (block.kind === "file") {
            return (
              <div
                key={i}
                className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <ArtifactFileCard
                  target={artifactTarget}
                  artifactId={block.artifactId}
                  name={block.name}
                  mimeType={block.mimeType}
                  size={block.size}
                  zone={message.role === "user" ? "moodboard" : "creation"}
                />
              </div>
            );
          }
          if (block.kind === "text" && message.role === "user") {
            const parsed = parseUserMessageDisplay(block.text);
            const bodySegments = parseInlineUserMentions(parsed.body);
            // User bubbles stay literal text on web and mobile. Only explicit URLs,
            // email addresses and page links are links, so a sent address is tappable
            // without formatting bold or headings.
            return (
              <div key={i} className="flex max-w-full flex-col items-end gap-1.5">
                {parsed.tags.length > 0 ? (
                  <div
                    data-testid="user-message-context-tags"
                    className="flex max-w-full flex-wrap justify-end gap-1.5"
                  >
                    {parsed.tags.map((tag, tagIdx) => {
                      const entityKind = mapContextTagToEntityKind(tag.kind);
                      const prefix =
                        tag.kind === "focus" || tag.kind === "side" || tag.kind === "scope"
                          ? undefined
                          : entityPrefixLabel(entityKind);
                      return (
                        <ChatEntityPill
                          key={`${tag.kind}:${tag.label}:${tagIdx}`}
                          kind={entityKind}
                          surface="message-top"
                          prefix={prefix}
                          label={tag.label}
                          className="max-w-[280px]"
                        />
                      );
                    })}
                  </div>
                ) : null}
                <div className="relative flex w-fit max-w-full justify-end [@media(hover:none)]:w-full [@media(hover:none)]:flex-wrap">
                  <div
                    data-testid="message-user-bubble"
                    data-quote-message-id={quoteMessageId}
                    className={cn(
                      "max-w-full whitespace-pre-wrap wrap-anywhere rounded-2xl px-4 py-2.5 text-body-lg",
                      author
                        ? "bg-muted text-foreground/90"
                        : "bg-chat-user text-chat-user-foreground",
                    )}
                    dir="auto"
                  >
                    {bodySegments.map((segment, segIdx) =>
                      segment.type === "mention" ? (
                        <span
                          key={segIdx}
                          data-testid="user-inline-mention"
                          className={cn(
                            "mx-0.5 inline-flex items-center rounded-full px-2 py-0.5 align-baseline text-[12px] font-medium",
                            author
                              ? "border border-border/80 bg-card text-foreground"
                              : "border border-white/20 bg-white/14 text-current",
                          )}
                        >
                          {segment.text}
                        </span>
                      ) : (
                        <LinkifiedText key={segIdx} onOpenPage={openPage}>
                          {segment.text}
                        </LinkifiedText>
                      ),
                    )}
                  </div>
                  {i === hoverAnchorIndex ? hoverActions : null}
                </div>
              </div>
            );
          }
          if (block.kind === "text") {
            return (
              <div
                key={i}
                className="relative flex w-fit max-w-full justify-start [@media(hover:none)]:w-full [@media(hover:none)]:flex-wrap"
              >
                <div
                  data-testid="message-bot-bubble"
                  className="max-w-full rounded-2xl bg-muted px-4 py-2.5 text-body-lg text-foreground"
                  dir="auto"
                >
                  <div data-quote-message-id={quoteMessageId}>
                    <ChatMarkdown
                      renderMention={renderMention}
                      onOpenPage={openPage}
                      onOpenCanvasCard={openCanvasCard}
                      renderCanvasCard={renderCanvasCard}
                      onSendToCanvas={sendToCanvas}
                    >
                      {block.text}
                    </ChatMarkdown>
                  </div>
                </div>
                {i === hoverAnchorIndex ? hoverActions : null}
              </div>
            );
          }
          if (block.kind === "card") {
            return (
              <div key={i} className="flex justify-start">
                <div className="flex flex-col gap-2 rounded-2xl bg-muted px-5 py-4">
                  {block.lines.map((line) => (
                    <div key={line.k} className="flex items-center gap-2.5 text-body-lg">
                      <Check
                        className="size-4 shrink-0 text-success"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      <span className="font-semibold text-foreground">{line.k}</span>
                      <span className="text-muted-foreground">→</span>
                      <span>{line.v}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          }
          if (block.kind === "ask") {
            return (
              <div key={i} className="relative w-full min-w-0">
                {block.outgoingDraft ? (
                  <OutgoingDraftCard
                    block={block}
                    message={message}
                    target={artifactTarget}
                    canAnswer={canAnswer}
                  />
                ) : (
                  <AskCard
                    block={block}
                    answerIsSeparate={separateAnswers?.has(block)}
                    canAnswer={canAnswer}
                    canDismiss={canDismiss}
                    onAnswer={(text, fields, remember) =>
                      onAnswer(message, text, fields, undefined, remember)
                    }
                    onDismiss={() => onAnswer(message, "", undefined, true)}
                    rpc={rpc}
                    onOpenAgentImport={onOpenAgentImport}
                  />
                )}
                {i === hoverAnchorIndex ? hoverActions : null}
              </div>
            );
          }
          if (block.kind === "cloud_agent") return <CloudAgentCard key={i} block={block} />;
          if (block.kind === "skill_draft") {
            return (
              <div key={`${i}:${block.skillId}`} className="flex justify-start">
                <SkillDraftCard block={block} onRefresh={onRefresh} onAddRoutine={onAddRoutine} />
              </div>
            );
          }
          if (block.kind === "computer") {
            return (
              <ComputerCard
                key={i}
                block={block}
                botId={message.botId}
                runId={message.runId}
                onOpen={onOpenComputer}
                onRelease={onReleaseComputer}
              />
            );
          }
          return null;
        })}
        {hoverAnchorIndex === -1 ? hoverActions : null}
      </div>
      {pageCards}
    </>
  );
});

function mapContextTagToEntityKind(kind: UserMessageContextTagKind): ChatEntityKind {
  switch (kind) {
    case "skill":
      return "skill";
    case "command":
      return "command";
    case "mcp":
      return "mcp";
    case "design-system":
      return "design-system";
    case "workflow":
      return "workflow";
    case "web":
    case "scope":
      return "web";
    case "canvas":
      return "canvas";
    case "selection":
      return "selection";
    case "figma":
      return "figma";
    case "attachment":
      return "file";
    case "focus":
      return "focus";
    case "side":
      return "side";
    default:
      return "tool";
  }
}

/** A bot named inline in its color. A deleted, archived, or missing bot keeps only its name. */
function BotMention({
  block,
  color,
  avatarSet,
  onOpenBot,
}: {
  block: ChildBotBlock;
  color: string | undefined;
  avatarSet?: BotAvatarSet;
  onOpenBot: (botId: string) => void;
}) {
  const live = block.status === "created" && color;
  const name = (
    <span
      dir="auto"
      className="font-medium"
      style={live ? { color: resolvePersonaColorDef(block.botId, color).hex } : undefined}
    >
      {block.name}
    </span>
  );
  if (!live) {
    return (
      <span data-testid="bot-mention" className="inline-flex items-baseline gap-1.5">
        <UserRound className="size-4 self-center text-muted-foreground" aria-hidden="true" />
        {name}
      </span>
    );
  }
  return (
    <button
      type="button"
      data-testid="bot-mention"
      onClick={() => onOpenBot(block.botId)}
      className="-mx-1 inline-flex items-baseline gap-1.5 rounded-md px-1 transition-colors hover:bg-accent"
    >
      <span className="self-center">
        <BotAvatar avatarSet={avatarSet} color={color} identity={block.botId} size={18} />
      </span>
      {name}
    </button>
  );
}
