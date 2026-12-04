import { purgeClearedConversationMemory } from "@opendesignbot/adapters";
import type { Actor } from "@opendesignbot/contracts";
import type { RouterDeps } from "../router.js";
import { computerContext } from "../routes/shared.js";

export function purgeClearedThreadMemory(
  deps: Pick<RouterDeps, "prisma" | "memoryProviders" | "jobs">,
  actor: Actor,
  target: Parameters<typeof purgeClearedConversationMemory>[2],
  historyCompactionGeneration: number,
): Promise<void> {
  return purgeClearedConversationMemory(
    deps,
    computerContext(
      actor,
      target.kind === "group" ? (target.memberBotIds[0] ?? "") : target.botId,
      `thread-clear:${target.threadId}`,
    ),
    target,
    historyCompactionGeneration,
  );
}
