import { ChatMarkdown } from "@designpod/chat-ui/web";
import type { AskReceipt, LoginFieldInput, ThreadMessage } from "@designpod/contracts";
import { AGENT_IMPORT_ASK_ACTION_ID, BOT_INSTRUCTIONS_MAX_LENGTH } from "@designpod/contracts";
import {
  askOptionLetter,
  isApprovalAskBlock,
  isQuestionAskBlock,
  isSecretAskBlock,
  receiptItems,
  resolveAskChoice,
  selectedAskActionLabel,
} from "@designpod/core";
import { routineApprovalActionLabel } from "@designpod/i18n/routine-approval";
import { bestEffort } from "@designpod/logging/best-effort";
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Textarea,
} from "@designpod/ui-web";
import { t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Check, Ellipsis as MoreHorizontal, Paperclip, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useMemo, useState } from "react";
import { loomProjectsApi } from "../../lib/loom/loom-api-client";
import { useLoomCanvasContext } from "../../lib/loom/loom-canvas-navigation";
import type { RpcClient } from "../../lib/query/rpc";
import { rpc as selectedSpaceRpc } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { BuiCard } from "../ai/primitives";
import type { AskPickedAsset } from "./AskAssetPicker";
import {
  AskAssetPicker,
  extractCanvasSelectableItems,
  materializePickedAssets,
} from "./AskAssetPicker";
import { AskOutlineEditor, stripLeadingOutlineIndex } from "./AskOutlineEditor";
import type { AskEditableOutlineRow } from "./ask-multimodal";
import {
  formatMultimodalAskAnswer,
  hasAskActionMedia,
  isInteractiveMultiModeAsk,
  isVisualAskAction,
  parseAnsweredMultimodalSummary,
} from "./ask-multimodal";
import { OptionRow } from "./OptionRow";
import { RoutineApprovalDetail } from "./RoutineApprovalDetail";
import { SecretAskCard } from "./SecretAskCard";

export type AskBlock = Extract<ThreadMessage["blocks"][number], { kind: "ask" }>;

function ReceiptRow({
  name,
  amount,
  className,
}: {
  name: string;
  amount: string;
  className?: string;
}) {
  return (
    <li className={`flex items-baseline justify-between gap-4 ${className ?? ""}`}>
      <span className="min-w-0 break-words">{name}</span>
      <span className="shrink-0 tabular-nums">{amount}</span>
    </li>
  );
}

/** A payment's order as the page shows it: its lines, then what is paid, then where it came from. */
function AskReceiptView({ receipt }: { receipt: AskReceipt }) {
  const { button, more, amount, total } = receipt;
  const items = receiptItems(receipt.items, [t`Total`, t`On the button`]);
  const count = more ? `${more.count}${more.atLeast ? "+" : ""}` : "";
  const lines = items.length > 0 || more || total;
  return (
    <div data-testid="ask-receipt" className="mt-3 text-body-lg leading-[1.5] text-foreground">
      {lines ? (
        <ul className="space-y-1 border-b border-border pb-2.5">
          {items.map((item, index) => (
            // Page lines can repeat, so their place is their key.
            <ReceiptRow key={index} name={item.name} amount={item.amount} />
          ))}
          {more ? <li className="text-muted-foreground">{t`${count} more`}</li> : null}
          {total ? <ReceiptRow name={t`Total`} amount={total} /> : null}
        </ul>
      ) : null}
      {amount ? (
        <ul className={lines ? "pt-2.5" : undefined}>
          <ReceiptRow
            className="font-medium"
            name={receipt.amountSource === "button" ? t`On the button` : t`Total`}
            amount={amount}
          />
        </ul>
      ) : null}
      <p className="mt-2.5 text-body-sm leading-[1.45] text-muted-foreground">
        {button
          ? t`Button “${button}” · read from the page, not checked`
          : t`Read from the page, not checked`}
      </p>
    </div>
  );
}

function formatAnsweredState(
  answer: string | undefined,
  approval: boolean,
  outcome?: "created" | "cancelled",
  actions?: AskBlock["actions"],
): string {
  if (!answer) return t`Answered`;
  if (!approval) return answer === "approved" ? t`Sent` : selectedAskActionLabel(answer, actions);
  if (outcome === "created") return t`Created`;
  if (outcome === "cancelled") return t`Cancelled`;
  if (answer === "allow") return allowsSpace(actions) ? t`Allowed in this space` : t`Allowed once`;
  if (answer === "always") return t`Always allowed`;
  if (answer === "deny") return t`Denied`;
  return t`Answered: ${answer}`;
}

/**
 * The server's labels on the user's-computer approval, whose "allow" covers the whole space. Cards
 * from before it covered the space carry the older label.
 */
const ALLOW_IN_SPACE = new Set(["Allow in this space", "Allow for this chat"]);

function allowsSpace(actions: AskBlock["actions"]): boolean {
  return actions?.some((action) => ALLOW_IN_SPACE.has(action.label)) ?? false;
}

function approvalActionLabel(
  id: string,
  fallback: string,
  outcome?: "created" | "cancelled",
  site?: string,
): string {
  if (outcome === "created") return t`Create space`;
  if (outcome === "cancelled") return t`Cancel`;
  if (id === "allow" && ALLOW_IN_SPACE.has(fallback)) return t`Allow in this space`;
  // The server's label when approving makes the change itself, as replacing another bot's instructions.
  if (id === "allow" && fallback === "Apply now") return t`Apply now`;
  if (id === "allow") return t`Allow once`;
  if (id === "always") return site ? t`Always allow ${site}` : t`Always allow this tool`;
  if (id === "deny") return t`Deny`;
  return fallback;
}

export type AskCardProps = {
  block: AskBlock;
  canAnswer: boolean;
  answerIsSeparate?: boolean;
  canDismiss: boolean;
  /** A login card answers with its fields and an empty `text`; `remember` false uses it once. */
  onAnswer: (text: string, fields?: LoginFieldInput[], remember?: false) => Promise<void>;
  /** Turns down a secret request without a value. */
  onDismiss: () => Promise<void>;
  /** The chat's space; Undo goes there even if another tab selects a different space. */
  rpc?: RpcClient;
  /** Opens the agent import, for the option a first bot's opening question offers. */
  onOpenAgentImport?: () => void;
  /** Optional override for `data-testid` on the outer card. */
  testId?: string;
  /** Optional subtle metadata header rendered above the prompt (e.g. workflow origin). */
  headerMeta?: ReactNode;
  /** Optional subtle footer actions rendered inside the card below options (e.g. workflow skip/regenerate). */
  extraFooter?: ReactNode;
};

/** A question, approval or protected-input request from the bot. */
export function AskCard(props: AskCardProps) {
  return isSecretAskBlock(props.block) ? (
    <SecretAskCard {...props} />
  ) : (
    <PromptAskCard {...props} />
  );
}

function PromptAskCard({
  block,
  canAnswer,
  answerIsSeparate,
  onAnswer,
  rpc = selectedSpaceRpc,
  onOpenAgentImport,
  testId,
  headerMeta,
  extraFooter,
}: AskCardProps) {
  const { t } = useLingui();
  const idPrefix = useId();
  const { agentId, activeProjectId } = useLoomCanvasContext();
  const [editing, setEditing] = useState(false);
  const [answer, setAnswer] = useState(block.instructionUpdate?.after ?? "");
  const [acceptedAnswer, setAcceptedAnswer] = useState<string>();
  const [undone, setUndone] = useState(false);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedOptionIds, setSelectedOptionIds] = useState<string[]>([]);
  const [pickedAssets, setPickedAssets] = useState<AskPickedAsset[]>([]);
  const [customNote, setCustomNote] = useState("");
  const [extraDrawerOpen, setExtraDrawerOpen] = useState(false);
  const [canvasThumbMap, setCanvasThumbMap] = useState<Record<string, string>>({});
  const outlineSourceKey = JSON.stringify(block.outline ?? []);
  const [outlineRows, setOutlineRows] = useState<AskEditableOutlineRow[]>(() =>
    (block.outline ?? []).map((item) => ({
      id: item.id,
      title: stripLeadingOutlineIndex(item.title),
      note: item.note,
      enabled: item.enabled !== false,
    })),
  );
  useEffect(() => {
    setOutlineRows(
      (block.outline ?? []).map((item) => ({
        id: item.id,
        title: stripLeadingOutlineIndex(item.title),
        note: item.note,
        enabled: item.enabled !== false,
      })),
    );
  }, [outlineSourceKey]);
  const hasOutline = Boolean(block.outline && block.outline.length > 0);
  const enabledOutlineRows = outlineRows.filter(
    (row) => row.enabled && row.title.trim().length > 0,
  );
  const submitting = pendingAction !== null;
  const answered = block.status === "answered" || acceptedAnswer !== undefined;
  const answeredQuestion = answered && isQuestionAskBlock(block);
  const displayedAnswer = block.status === "answered" ? block.answer : acceptedAnswer;
  const approvalActions = isApprovalAskBlock(block) ? block.actions : undefined;
  // The import option opens the importer instead of answering, so it has no place once answered.
  const askActions = block.actions?.filter(
    (action) =>
      action.id !== AGENT_IMPORT_ASK_ACTION_ID ||
      (onOpenAgentImport && block.status !== "answered"),
  );
  const displayActions = block.instructionUpdate
    ? askActions?.flatMap((action) =>
        action.id === "allow" ? [action, { id: "edit", label: t`Edit` }] : [action],
      )
    : askActions;
  const optionQuestion =
    !approvalActions && !block.instructionUpdate && Boolean(askActions?.length);
  const visualOptionQuestion = optionQuestion && Boolean(askActions?.some(isVisualAskAction));
  const mediaVisualOptionQuestion = optionQuestion && Boolean(askActions?.some(hasAskActionMedia));
  const multimodalQuestion =
    !approvalActions &&
    !block.instructionUpdate &&
    isQuestionAskBlock(block) &&
    isInteractiveMultiModeAsk(block);
  const explicitSubmitMode = multimodalQuestion || extraDrawerOpen;
  const hasAgentImportOption = Boolean(
    askActions?.some((action) => action.id === AGENT_IMPORT_ASK_ACTION_ID),
  );
  const parsedAnsweredSummary = useMemo(
    () =>
      answered
        ? parseAnsweredMultimodalSummary(displayedAnswer, askActions)
        : { selectedActionIds: [], outlineLines: [], assetLines: [], customNote: undefined },
    [answered, displayedAnswer, askActions],
  );
  const chosenOption =
    answered && displayedAnswer ? resolveAskChoice(displayedAnswer, askActions) : undefined;
  // Typed replies already have their own message; the question must not repeat them.
  const typedAnswer =
    answered &&
    !optionQuestion &&
    !multimodalQuestion &&
    !approvalActions &&
    !block.instructionUpdate &&
    displayedAnswer !== "approved"
      ? displayedAnswer
      : undefined;

  const canvasCardActionIds =
    askActions
      ?.map((action) => action.canvasCardId ?? "")
      .filter(Boolean)
      .join(",") ?? "";

  useEffect(() => {
    if (!agentId || !canvasCardActionIds) return;
    let cancelled = false;
    void bestEffort(
      "ask-card-canvas-thumbs",
      loomProjectsApi.getCanvasState(agentId, activeProjectId ?? undefined).then((res) => {
        if (cancelled) return;
        const cards = extractCanvasSelectableItems(res.state, agentId);
        const map: Record<string, string> = {};
        for (const card of cards) {
          if (card.kind === "image" && card.mediaUrl) map[card.cardId] = card.mediaUrl;
        }
        setCanvasThumbMap(map);
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [agentId, activeProjectId, canvasCardActionIds]);

  async function submitAnswer(value: string) {
    if (submitting || !value.trim()) return;
    const submitValue = value.trim();
    setPendingAction(submitValue);
    setError(null);
    try {
      await onAnswer(submitValue);
      setAcceptedAnswer(submitValue);
    } catch (err) {
      setError(errorText(err, t`Could not submit this answer`));
    } finally {
      setPendingAction(null);
    }
  }

  function toggleQuestionOption(actionId: string) {
    if (block.allowMultiple) {
      setSelectedOptionIds((current) =>
        current.includes(actionId)
          ? current.filter((id) => id !== actionId)
          : [...current, actionId],
      );
      return;
    }
    setSelectedOptionIds((current) => (current.includes(actionId) ? [] : [actionId]));
  }

  function moveOutlineRow(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= outlineRows.length) return;
    setOutlineRows((prev) => {
      const copy = [...prev];
      const current = copy[index]!;
      copy[index] = copy[target]!;
      copy[target] = current;
      return copy;
    });
  }

  function addOutlineRow() {
    setOutlineRows((prev) => {
      if (prev.length >= 20) return prev;
      return [
        ...prev,
        {
          id: `custom-${Date.now().toString(36)}-${prev.length + 1}`,
          title: t`New section`,
          enabled: true,
        },
      ];
    });
  }

  async function submitMultimodalQuestion() {
    if (submitting) return;
    const selectedActions = (askActions ?? []).filter((action) =>
      selectedOptionIds.includes(action.id),
    );
    if (
      selectedActions.length === 0 &&
      pickedAssets.length === 0 &&
      enabledOutlineRows.length === 0 &&
      !customNote.trim()
    ) {
      return;
    }
    setPendingAction("multimodal-submit");
    setError(null);
    try {
      const materializedAssets =
        pickedAssets.length > 0 ? await materializePickedAssets(pickedAssets, agentId) : [];
      const formatted = formatMultimodalAskAnswer({
        selectedActions,
        assets: materializedAssets,
        ...(hasOutline ? { outline: outlineRows } : {}),
        customNote,
        allowMultiple: block.allowMultiple,
      });
      if (!formatted.trim()) return;
      await onAnswer(formatted);
      setAcceptedAnswer(formatted);
    } catch (err) {
      setError(errorText(err, t`Could not submit this answer`));
    } finally {
      setPendingAction(null);
    }
  }

  const { instructionUpdate, settingsUpdate, routineUpdate } = block;
  const always = routineUpdate && displayActions?.find((action) => action.id === "always");
  const inlineActions = always
    ? displayActions?.filter((action) => action !== always)
    : displayActions;
  const undo = instructionUpdate?.undoVersionId
    ? {
        label: t`Instructions updated`,
        run: () =>
          rpc.bots.restoreInstructions({
            botId: instructionUpdate.botId,
            versionId: instructionUpdate.undoVersionId!,
            expectedInstructions: instructionUpdate.after,
            undo: true,
          }),
      }
    : settingsUpdate
      ? {
          label: t`Settings updated`,
          run: () =>
            rpc.bots.update({
              botId: settingsUpdate.botId,
              ...settingsUpdate.before,
              expectedSettings: settingsUpdate.after,
            }),
        }
      : undefined;
  if (undo)
    return (
      <BuiCard className="px-5 py-4">
        <div className="flex items-center gap-2 text-body">
          {undo.label}
          <Button
            variant="link"
            disabled={undone || submitting}
            onClick={async () => {
              setPendingAction("undo");
              setError(null);
              try {
                await undo.run();
                setUndone(true);
              } catch (err) {
                setError(errorText(err));
              } finally {
                setPendingAction(null);
              }
            }}
          >
            {undone ? <Trans>Restored</Trans> : <Trans>Undo</Trans>}
          </Button>
          {error ? <span className="text-destructive">{error}</span> : null}
        </div>
      </BuiCard>
    );

  return (
    <BuiCard
      data-testid={
        testId ??
        (routineUpdate
          ? "routine-approval-card"
          : block.instructionUpdate
            ? "instruction-approval-card"
            : isQuestionAskBlock(block)
              ? "question-card"
              : undefined)
      }
      className={cn(
        "@container w-full min-w-0 px-3.5 py-3.5 @[420px]:px-5 @[420px]:py-4",
        routineUpdate ? "max-w-md" : "max-w-xl",
        answeredQuestion && "opacity-50 [&_button:disabled]:opacity-100",
      )}
    >
      {headerMeta ? <div className="mb-2">{headerMeta}</div> : null}
      <div
        className={cn(
          "text-body-lg leading-[1.5] text-foreground",
          routineUpdate && "font-semibold",
        )}
      >
        {block.instructionUpdate ? (
          <Trans>Update instructions?</Trans>
        ) : (
          <ChatMarkdown>{block.text}</ChatMarkdown>
        )}
      </div>
      {routineUpdate ? (
        <RoutineApprovalDetail review={routineUpdate} />
      ) : block.receipt ? (
        <AskReceiptView receipt={block.receipt} />
      ) : block.detail ? (
        <pre
          data-testid="ask-detail"
          className={
            block.detailFormat === "text"
              ? "mt-3 max-h-72 overflow-auto whitespace-pre-wrap break-words font-sans text-body-lg leading-[1.5] text-foreground"
              : "mt-2.5 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-background px-3 py-2 font-mono text-body-sm leading-[1.6] text-foreground"
          }
        >
          {block.detail}
        </pre>
      ) : null}
      {block.instructionUpdate && editing && canAnswer && !answered ? (
        <form
          className="mt-3 space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submitAnswer(JSON.stringify({ instructions: answer }));
          }}
        >
          <Textarea
            aria-label={t`Instructions`}
            maxLength={BOT_INSTRUCTIONS_MAX_LENGTH}
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
          />
          <Button type="submit" disabled={submitting}>
            <Trans>Apply</Trans>
          </Button>
          <Button type="button" variant="outline" onClick={() => setEditing(false)}>
            <Trans>Cancel</Trans>
          </Button>
        </form>
      ) : optionQuestion || multimodalQuestion ? (
        // Options stay in place once answered: the chosen one is marked, the rest dim.
        <div className="mt-2.5 space-y-2.5">
          {!answered && hasOutline ? (
            <AskOutlineEditor
              idPrefix={idPrefix}
              rows={outlineRows}
              enabledCount={enabledOutlineRows.length}
              canAnswer={canAnswer}
              submitting={submitting}
              onToggle={(idx, enabled) => {
                setOutlineRows((prev) =>
                  prev.map((item, i) => (i === idx ? { ...item, enabled } : item)),
                );
              }}
              onMove={moveOutlineRow}
              onTitleChange={(idx, val) => {
                setOutlineRows((prev) =>
                  prev.map((item, i) => (i === idx ? { ...item, title: val } : item)),
                );
              }}
              onAdd={addOutlineRow}
            />
          ) : null}

          {askActions?.length ? (
            visualOptionQuestion ? (
              <div
                data-testid="ask-visual-options"
                className={cn(
                  "grid gap-2",
                  mediaVisualOptionQuestion
                    ? askActions.length >= 3
                      ? "grid-cols-1 @[320px]:grid-cols-2 @[460px]:grid-cols-3"
                      : askActions.length === 2
                        ? "grid-cols-1 @[320px]:grid-cols-2"
                        : "grid-cols-1"
                    : "grid-cols-1",
                )}
              >
                {askActions.map((action, index) => {
                  const thumbUrl =
                    action.imageUrl ??
                    (action.canvasCardId ? canvasThumbMap[action.canvasCardId] : undefined);
                  const selected = answered
                    ? chosenOption?.id === action.id ||
                      parsedAnsweredSummary.selectedActionIds.includes(action.id)
                    : explicitSubmitMode
                      ? selectedOptionIds.includes(action.id)
                      : undefined;
                  return (
                    <button
                      key={action.id}
                      type="button"
                      disabled={answered || !canAnswer || submitting}
                      aria-pressed={selected}
                      onClick={() => {
                        if (action.id === AGENT_IMPORT_ASK_ACTION_ID) {
                          onOpenAgentImport?.();
                          return;
                        }
                        if (explicitSubmitMode) {
                          toggleQuestionOption(action.id);
                        } else {
                          void submitAnswer(action.id);
                        }
                      }}
                      className={cn(
                        "group flex w-full flex-col overflow-hidden rounded-xl border text-start transition-all",
                        selected
                          ? "border-foreground bg-accent/60 ring-2 ring-foreground/20 disabled:opacity-100"
                          : "border-border/80 bg-background/70 hover:border-foreground/40 hover:bg-accent/40",
                        (answered || !canAnswer) && !selected && "opacity-75",
                      )}
                    >
                      {thumbUrl ? (
                        <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-border/60 bg-muted">
                          <img
                            src={thumbUrl}
                            alt={action.label}
                            className="size-full object-cover"
                          />
                          {selected ? (
                            <span className="absolute top-1.5 right-1.5 inline-flex size-5 items-center justify-center rounded-full bg-foreground text-background ring-2 ring-card">
                              <Check aria-hidden className="size-3" />
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                      {action.colors?.length ? (
                        <div className="flex h-3.5 w-full overflow-hidden border-b border-border/60">
                          {action.colors.map((color, colorIdx) => (
                            <span
                              key={`${color}-${colorIdx}`}
                              className="h-full flex-1"
                              style={{ backgroundColor: color }}
                              title={color}
                            />
                          ))}
                        </div>
                      ) : null}
                      <div
                        className={cn(
                          "flex items-start gap-2.5",
                          mediaVisualOptionQuestion ? "px-2.5 py-2" : "px-3 py-2.5",
                        )}
                      >
                        <span
                          aria-hidden
                          className={cn(
                            "grid size-5 shrink-0 place-items-center rounded-md border text-caption font-medium",
                            selected
                              ? "border-foreground bg-foreground text-background"
                              : "border-border bg-muted text-muted-foreground",
                          )}
                        >
                          {askOptionLetter(index)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div
                            title={action.label}
                            className={cn(
                              "text-body-sm font-medium text-foreground",
                              mediaVisualOptionQuestion
                                ? "truncate"
                                : "whitespace-normal break-words leading-snug",
                            )}
                          >
                            {pendingAction === action.id ? <Trans>Sending…</Trans> : action.label}
                          </div>
                          {action.description ? (
                            <div
                              className={cn(
                                "mt-0.5 text-caption text-muted-foreground",
                                mediaVisualOptionQuestion
                                  ? "line-clamp-2 leading-snug"
                                  : "whitespace-normal break-words leading-relaxed",
                              )}
                            >
                              {action.description}
                            </div>
                          ) : null}
                        </div>
                        {!thumbUrl && selected ? (
                          <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-foreground" />
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-0.5">
                {askActions.map((action, index) => {
                  const selected = answered
                    ? chosenOption?.id === action.id ||
                      parsedAnsweredSummary.selectedActionIds.includes(action.id)
                    : explicitSubmitMode
                      ? selectedOptionIds.includes(action.id)
                      : undefined;
                  return (
                    <OptionRow
                      key={action.id}
                      letter={askOptionLetter(index)}
                      // Only an answered card says which option was chosen; before that they are plain actions.
                      selected={selected}
                      disabled={answered || !canAnswer || submitting}
                      onClick={() => {
                        if (action.id === AGENT_IMPORT_ASK_ACTION_ID) {
                          onOpenAgentImport?.();
                          return;
                        }
                        if (explicitSubmitMode) {
                          toggleQuestionOption(action.id);
                        } else {
                          void submitAnswer(action.id);
                        }
                      }}
                    >
                      {pendingAction === action.id ? (
                        <Trans>Sending…</Trans>
                      ) : action.id === AGENT_IMPORT_ASK_ACTION_ID ? (
                        <Trans>Move from another assistant</Trans>
                      ) : (
                        action.label
                      )}
                    </OptionRow>
                  );
                })}
              </div>
            )
          ) : null}

          {!answered && canAnswer && (block.assetPicker?.enabled || extraDrawerOpen) ? (
            <AskAssetPicker
              sources={block.assetPicker?.sources}
              kinds={block.assetPicker?.kinds}
              maxItems={block.assetPicker?.maxItems}
              label={block.assetPicker?.label}
              selected={pickedAssets}
              onChange={setPickedAssets}
              disabled={submitting}
            />
          ) : null}

          {!answered && canAnswer && (block.allowCustomInput || extraDrawerOpen) ? (
            <div className="space-y-1.5">
              <Textarea
                aria-label={t`Additional notes`}
                placeholder={t`Optional: add requirements, preferences, or revision notes…`}
                rows={2}
                value={customNote}
                disabled={submitting}
                onChange={(event) => setCustomNote(event.target.value)}
                className="min-h-[64px] resize-y text-body-sm"
              />
            </div>
          ) : null}

          {!answered && canAnswer && explicitSubmitMode ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {!multimodalQuestion && extraDrawerOpen ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setExtraDrawerOpen(false);
                    setPickedAssets([]);
                    setCustomNote("");
                    setSelectedOptionIds([]);
                  }}
                  className="text-caption text-muted-foreground hover:text-foreground"
                >
                  {t`Collapse options`}
                </button>
              ) : block.allowMultiple ? (
                <span className="inline-flex items-center gap-1 text-caption text-muted-foreground">
                  <Sparkles className="size-3" />
                  {t`Multiple choices supported`}
                </span>
              ) : (
                <span />
              )}
              <Button
                type="button"
                disabled={
                  submitting ||
                  (selectedOptionIds.length === 0 &&
                    pickedAssets.length === 0 &&
                    enabledOutlineRows.length === 0 &&
                    !customNote.trim())
                }
                onClick={() => void submitMultimodalQuestion()}
                className="rounded-full px-4"
              >
                {pendingAction === "multimodal-submit"
                  ? t`Submitting…`
                  : hasOutline && enabledOutlineRows.length > 0
                    ? `${t`Confirm outline`} (${enabledOutlineRows.length})`
                    : t`Submit`}
              </Button>
            </div>
          ) : null}

          {!answered &&
          canAnswer &&
          !explicitSubmitMode &&
          optionQuestion &&
          !hasAgentImportOption ? (
            <div className="pt-0.5">
              <button
                type="button"
                onClick={() => setExtraDrawerOpen(true)}
                className="inline-flex items-center gap-1 text-caption text-muted-foreground transition-colors hover:text-foreground"
              >
                <Paperclip className="size-3" />
                <span>{t`Attach canvas/library assets or add notes`}</span>
              </button>
            </div>
          ) : null}

          {answered &&
          (parsedAnsweredSummary.outlineLines.length > 0 ||
            parsedAnsweredSummary.assetLines.length > 0 ||
            parsedAnsweredSummary.customNote) ? (
            <div
              data-testid="ask-answered-multimodal"
              className="space-y-1.5 rounded-xl border border-border/70 bg-background/60 px-3 py-2 text-body-sm text-muted-foreground"
            >
              {parsedAnsweredSummary.outlineLines.length > 0 ? (
                <div className="space-y-0.5 text-foreground/85">
                  {parsedAnsweredSummary.outlineLines.map((line, idx) => (
                    <div key={`${line}-${idx}`} className="break-words text-caption">
                      {line}
                    </div>
                  ))}
                </div>
              ) : null}
              {parsedAnsweredSummary.assetLines.map((line, idx) => (
                <div key={`${line}-${idx}`} className="flex items-start gap-1.5 break-words">
                  <Paperclip className="mt-0.5 size-3.5 shrink-0" />
                  <span>{line}</span>
                </div>
              ))}
              {parsedAnsweredSummary.customNote ? (
                <div className="break-words text-foreground/85">
                  {t`Additional notes: ${parsedAnsweredSummary.customNote}`}
                </div>
              ) : null}
            </div>
          ) : answered &&
            multimodalQuestion &&
            !chosenOption &&
            parsedAnsweredSummary.selectedActionIds.length === 0 ? (
            block.expired ? (
              <div className="text-body-sm font-medium text-muted-foreground">{t`Expired`}</div>
            ) : displayedAnswer && !answerIsSeparate ? (
              <blockquote
                data-testid="ask-answer"
                className="whitespace-pre-wrap break-words border-s-2 border-border ps-3 text-body-sm leading-[1.5] text-muted-foreground"
              >
                {displayedAnswer}
              </blockquote>
            ) : null
          ) : null}

          {answered ? (
            <span className="sr-only">{block.expired ? t`Expired` : t`Answered`}</span>
          ) : null}
        </div>
      ) : typedAnswer ? (
        answerIsSeparate ? null : (
          <blockquote
            data-testid="ask-answer"
            className="mt-3 whitespace-pre-wrap break-words border-s-2 border-border ps-3 text-body-lg leading-[1.5] text-muted-foreground"
          >
            {typedAnswer}
          </blockquote>
        )
      ) : answered ? (
        <div className="mt-3.5 flex items-center gap-1.5 text-body font-medium text-muted-foreground">
          {displayedAnswer === "deny" ||
          approvalActions?.find((action) => action.id === displayedAnswer)?.outcome ===
            "cancelled" ? null : (
            <Check aria-hidden className="size-4" />
          )}
          {block.expired
            ? t`Expired`
            : block.instructionUpdate
              ? displayedAnswer === "deny"
                ? t`Dismissed`
                : t`Allowed once`
              : formatAnsweredState(
                  displayedAnswer,
                  Boolean(approvalActions),
                  approvalActions?.find((action) => action.id === displayedAnswer)?.outcome,
                  askActions,
                )}
        </div>
      ) : !canAnswer ? (
        <div className="mt-3.5 text-body font-medium text-muted-foreground">
          <Trans>No longer active</Trans>
        </div>
      ) : inlineActions?.length ? (
        <div className="mt-3.5 flex flex-wrap gap-2">
          {inlineActions.map((action) => (
            <Button
              key={action.id}
              variant={action.id === "allow" ? "default" : "outline"}
              // Wraps long site names like the other cards' buttons.
              size={routineUpdate ? "sm" : undefined}
              className={
                routineUpdate
                  ? undefined
                  : "h-auto min-h-8 min-w-0 whitespace-normal py-1 text-start"
              }
              disabled={submitting}
              onClick={() =>
                action.id === "edit" && block.instructionUpdate
                  ? setEditing(true)
                  : void submitAnswer(action.id)
              }
            >
              {pendingAction === action.id ? (
                <Trans>Sending…</Trans>
              ) : action.id === "edit" ? (
                action.label
              ) : block.instructionUpdate ? (
                action.id === "allow" ? (
                  t`Apply`
                ) : (
                  t`Dismiss`
                )
              ) : (
                (routineUpdate && routineApprovalActionLabel(action.id)) ||
                approvalActionLabel(action.id, action.label, action.outcome, block.site)
              )}
            </Button>
          ))}
          {always ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={pendingAction === "always" ? t`Sending…` : t`More approval options`}
                render={
                  <Button
                    variant="outline"
                    size="icon-sm"
                    className="ms-auto"
                    disabled={submitting}
                  />
                }
              >
                <MoreHorizontal aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => void submitAnswer(always.id)}>
                  {routineApprovalActionLabel(always.id)}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      ) : null}

      {error ? <p className="mt-3 text-body-sm text-destructive">{error}</p> : null}
      {extraFooter}
    </BuiCard>
  );
}
