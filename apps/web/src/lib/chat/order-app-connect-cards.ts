import type { MessageBlock } from "@opendesignbot/contracts";

function isAppConnectOnlyMessage<Message extends { role: string; blocks: readonly MessageBlock[] }>(
  message: Message,
): boolean {
  return (
    message.role === "bot" &&
    message.blocks.length > 0 &&
    message.blocks.every((block) => block.kind === "app_connect")
  );
}

function sameBotTurn<Message extends { role: string; botId?: string; runId?: string }>(
  card: Message,
  candidate: Message,
): boolean {
  if (candidate.role !== "bot" || candidate.botId !== card.botId) return false;
  if (card.runId && candidate.runId && card.runId !== candidate.runId) return false;
  return true;
}

/**
 * Places `app_connect`-only bot cards below the sibling text reply within the same bot turn.
 * `connect_app` executes mid-turn and writes its card before the final reply is stored, so
 * reordering within the contiguous same-bot/same-run window keeps cards under the explanation
 * without ever crossing into another run or user turn.
 */
export function orderAppConnectCards<
  Message extends {
    id: string;
    role: string;
    botId?: string;
    runId?: string;
    blocks: readonly MessageBlock[];
  },
>(messages: readonly Message[]): readonly Message[] {
  if (!messages.some(isAppConnectOnlyMessage)) return messages;

  const result: Message[] = [];
  let changed = false;
  let index = 0;

  while (index < messages.length) {
    const current = messages[index]!;
    if (!isAppConnectOnlyMessage(current)) {
      result.push(current);
      index += 1;
      continue;
    }

    const windowCards: Message[] = [current];
    const windowOthers: Message[] = [];
    let end = index + 1;

    while (end < messages.length) {
      const candidate = messages[end]!;
      if (!sameBotTurn(current, candidate)) break;
      if (isAppConnectOnlyMessage(candidate)) {
        windowCards.push(candidate);
      } else {
        windowOthers.push(candidate);
      }
      end += 1;
    }

    let lastTextOtherIndex = -1;
    for (let i = 0; i < windowOthers.length; i += 1) {
      if (windowOthers[i]!.blocks.some((block) => block.kind === "text")) {
        lastTextOtherIndex = i;
      }
    }

    if (lastTextOtherIndex >= 0) {
      changed = true;
      for (let i = 0; i <= lastTextOtherIndex; i += 1) {
        result.push(windowOthers[i]!);
      }
      for (const card of windowCards) {
        result.push(card);
      }
      for (let i = lastTextOtherIndex + 1; i < windowOthers.length; i += 1) {
        result.push(windowOthers[i]!);
      }
      index = end;
    } else {
      result.push(current);
      index += 1;
    }
  }

  return changed ? result : messages;
}
