import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  Actor,
  EnqueueSharedComposerMessageInput,
  MessageAuthor,
  SharedComposerQueueSnapshot,
  SharedQueuedMessage,
} from "@designpod/contracts";
import { ACTIVE_RUN_STATUSES, BACKGROUND_RUN_TRIGGERS, newClientId } from "@designpod/core";
import type { PrismaClient, ThreadEvents } from "@designpod/db";
import { isOwnerRole, loadMessageAuthor, runAsSystem, runAsTenant } from "@designpod/db";
import { bestEffort, getLogger } from "@designpod/logging";
import type { ThreadTarget } from "./thread-target.js";
import { resolveThreadTarget } from "./thread-target.js";

const HIDDEN_CONTEXT_MARKER = "<!--DESIGNPOD_HIDDEN_CONTEXT_START-->";

export class SharedQueueHttpError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409;

  constructor(status: 400 | 401 | 403 | 404 | 409, message: string) {
    super(message);
    this.name = "SharedQueueHttpError";
    this.status = status;
  }
}

export type SharedQueueTargetInput = { botId?: string; groupId?: string };

interface PersistedChatQueue {
  readonly target: SharedQueueTargetInput;
  paused: boolean;
  items: SharedQueuedMessage[];
  lastDispatchedAt: number;
  lastSeenFailedRunId: string | null;
}

interface PersistedSpaceFile {
  spaceId: string;
  chats: Record<string, PersistedChatQueue>;
}

export interface SharedComposerQueueDeps {
  readonly dataDir: string;
  readonly prisma: PrismaClient;
  readonly events: Pick<ThreadEvents, "publishSpaceChange"> &
    Partial<Pick<ThreadEvents, "followSpaceChanges">>;
  readonly dispatchMessage: (
    actor: Actor,
    target: ThreadTarget,
    item: SharedQueuedMessage,
  ) => Promise<unknown>;
  readonly stopChatRuns: (actor: Actor, target: ThreadTarget) => Promise<unknown>;
  /** Resume persisted watchers on startup (defaults to true outside Vitest). */
  readonly watchPersistedOnStart?: boolean;
}

export interface SharedComposerQueueService {
  readonly list: (
    actor: Actor,
    input: SharedQueueTargetInput,
  ) => Promise<SharedComposerQueueSnapshot>;
  readonly enqueue: (
    actor: Actor,
    input: EnqueueSharedComposerMessageInput,
  ) => Promise<SharedComposerQueueSnapshot>;
  readonly updateText: (
    actor: Actor,
    input: SharedQueueTargetInput & { itemId: string; displayText: string },
  ) => Promise<SharedComposerQueueSnapshot>;
  readonly remove: (
    actor: Actor,
    input: SharedQueueTargetInput & { itemId: string },
  ) => Promise<SharedComposerQueueSnapshot>;
  readonly reorder: (
    actor: Actor,
    input: SharedQueueTargetInput & { fromId: string; toId: string },
  ) => Promise<SharedComposerQueueSnapshot>;
  readonly clear: (
    actor: Actor,
    input: SharedQueueTargetInput & { scope: "mine" | "all" },
  ) => Promise<SharedComposerQueueSnapshot>;
  readonly setPaused: (
    actor: Actor,
    input: SharedQueueTargetInput & { paused: boolean },
  ) => Promise<SharedComposerQueueSnapshot>;
  readonly sendNow: (
    actor: Actor,
    input: SharedQueueTargetInput & { itemId: string },
  ) => Promise<SharedComposerQueueSnapshot>;
  readonly close: () => void;
}

function chatKeyOf(target: ThreadTarget): string {
  return target.kind === "group" ? `group:${target.groupId}` : `bot:${target.botId}`;
}

function safeSpaceFileName(spaceId: string): string {
  const prefix = spaceId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48) || "space";
  const digest = createHash("sha256").update(spaceId).digest("hex").slice(0, 12);
  return `${prefix}-${digest}.json`;
}

function updatedPayloadText(previousPayload: string, nextDisplayText: string): string {
  const trimmed = nextDisplayText.trim();
  const hiddenIdx = previousPayload.indexOf(HIDDEN_CONTEXT_MARKER);
  return hiddenIdx >= 0 ? `${trimmed}\n\n${previousPayload.slice(hiddenIdx)}` : trimmed;
}

function toTargetInput(target: ThreadTarget): SharedQueueTargetInput {
  return target.kind === "group" ? { groupId: target.groupId } : { botId: target.botId };
}

export function createSharedComposerQueueService(
  deps: SharedComposerQueueDeps,
): SharedComposerQueueService {
  const storageDir = resolve(deps.dataDir, "loom-engine", "composer-queues");
  mkdirSync(storageDir, { recursive: true });

  const spaceStates = new Map<string, PersistedSpaceFile>();
  const chatLocks = new Map<string, Promise<unknown>>();
  const spaceWatchers = new Map<string, AbortController>();
  let closed = false;

  const filePathFor = (spaceId: string) => join(storageDir, safeSpaceFileName(spaceId));

  const readSpaceState = (spaceId: string): PersistedSpaceFile => {
    const existing = spaceStates.get(spaceId);
    if (existing) return existing;
    const file = filePathFor(spaceId);
    let loaded: PersistedSpaceFile = { spaceId, chats: {} };
    try {
      const raw = readFileSync(file, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedSpaceFile>;
      if (
        parsed &&
        typeof parsed === "object" &&
        parsed.chats &&
        typeof parsed.chats === "object"
      ) {
        const chats: Record<string, PersistedChatQueue> = {};
        for (const [chatKey, chat] of Object.entries(parsed.chats)) {
          if (!chat || typeof chat !== "object" || !Array.isArray(chat.items)) continue;
          chats[chatKey] = {
            target: chat.target ?? {},
            paused: Boolean(chat.paused),
            items: chat.items,
            lastDispatchedAt: typeof chat.lastDispatchedAt === "number" ? chat.lastDispatchedAt : 0,
            lastSeenFailedRunId:
              typeof chat.lastSeenFailedRunId === "string" ? chat.lastSeenFailedRunId : null,
          };
        }
        loaded = { spaceId, chats };
      }
    } catch {
      // Fresh space queue state when no file exists yet.
    }
    spaceStates.set(spaceId, loaded);
    return loaded;
  };

  const persistSpaceState = (spaceId: string, state: PersistedSpaceFile): void => {
    const file = filePathFor(spaceId);
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify(state), "utf8");
    renameSync(tmp, file);
  };

  const getOrCreateChat = (
    spaceState: PersistedSpaceFile,
    chatKey: string,
    target: SharedQueueTargetInput,
  ): PersistedChatQueue => {
    let chat = spaceState.chats[chatKey];
    if (!chat) {
      chat = {
        target,
        paused: false,
        items: [],
        lastDispatchedAt: 0,
        lastSeenFailedRunId: null,
      };
      spaceState.chats[chatKey] = chat;
    }
    return chat;
  };

  const withChatLock = async <T>(
    spaceId: string,
    chatKey: string,
    fn: () => Promise<T>,
  ): Promise<T> => {
    const key = `${spaceId}::${chatKey}`;
    const prev = chatLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolveLock) => {
      release = resolveLock;
    });
    const nextChain = prev.catch(() => undefined).then(() => gate);
    chatLocks.set(key, nextChain);
    await prev.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (chatLocks.get(key) === nextChain) {
        chatLocks.delete(key);
      }
    }
  };

  const publishQueueChanged = (spaceId: string): void => {
    void bestEffort(
      "composerQueue.publishChange",
      deps.events.publishSpaceChange?.(spaceId, "composerQueue"),
    );
  };

  const spaceHasQueuedItems = (spaceId: string): boolean => {
    const state = readSpaceState(spaceId);
    return Object.values(state.chats).some((chat) => chat.items.length > 0);
  };

  const stopSpaceWatcherIfIdle = (spaceId: string): void => {
    if (spaceHasQueuedItems(spaceId)) return;
    const existing = spaceWatchers.get(spaceId);
    if (existing) {
      existing.abort();
      spaceWatchers.delete(spaceId);
    }
  };

  const findHoldingRun = async (actor: Actor, threadId: string) => {
    return runAsTenant(actor, () =>
      deps.prisma.run.findFirst({
        where: {
          threadId,
          status: { in: [...ACTIVE_RUN_STATUSES] },
          trigger: { notIn: [...BACKGROUND_RUN_TRIGGERS] },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, userId: true, status: true },
      }),
    );
  };

  const resolveIsOwner = async (actor: Actor): Promise<boolean> => {
    const membership = await runAsTenant(actor, () =>
      deps.prisma.spaceMember.findUnique({
        where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
        select: { role: true },
      }),
    );
    return membership?.role ? isOwnerRole(membership.role) : false;
  };

  const resolveTarget = async (
    actor: Actor,
    input: SharedQueueTargetInput,
  ): Promise<ThreadTarget> => {
    return runAsTenant(actor, () => resolveThreadTarget(deps.prisma, actor, input));
  };

  const buildSnapshot = async (
    actor: Actor,
    target: ThreadTarget,
    chat: PersistedChatQueue,
    isOwner?: boolean,
  ): Promise<SharedComposerQueueSnapshot> => {
    const [holdingRun, owner] = await Promise.all([
      findHoldingRun(actor, target.threadId),
      isOwner === undefined ? resolveIsOwner(actor) : Promise.resolve(isOwner),
    ]);
    return {
      chatKey: chatKeyOf(target),
      paused: chat.paused,
      activeRunUserId: holdingRun?.userId ?? null,
      canManageAll: owner,
      items: chat.items,
    };
  };

  const resolveAuthor = async (actor: Actor): Promise<MessageAuthor> => {
    const found = await runAsTenant(actor, () =>
      loadMessageAuthor(deps.prisma, actor.userId),
    ).catch(() => undefined);
    if (found) return found;
    return {
      id: actor.userId,
      name: actor.email || actor.userId,
      image: null,
    };
  };

  const resolveDispatchActor = async (spaceId: string, userId: string): Promise<Actor> => {
    let email = "";
    try {
      const user = await runAsSystem("shared composer queue dispatch actor", () =>
        deps.prisma.user.findUnique({
          where: { id: userId },
          select: { email: true },
        }),
      );
      email = user?.email ?? "";
    } catch {
      // Fallback gracefully when user email lookup fails or is omitted in mocks.
    }
    return {
      userId,
      spaceId,
      email,
      isDeploymentOwner: false,
    };
  };

  const drainChat = async (spaceId: string, chatKey: string): Promise<void> => {
    if (closed) return;
    await withChatLock(spaceId, chatKey, async () => {
      if (closed) return;
      const state = readSpaceState(spaceId);
      const chat = state.chats[chatKey];
      if (!chat || chat.paused || chat.items.length === 0) return;

      const head = chat.items[0]!;
      const actor = await resolveDispatchActor(spaceId, head.author.id);
      let target: ThreadTarget;
      try {
        target = await resolveTarget(actor, chat.target);
      } catch (error) {
        getLogger().warn("shared composer queue dropped unreachable chat target", {
          spaceId,
          chatKey,
          error,
        });
        chat.items = [];
        chat.paused = false;
        persistSpaceState(spaceId, state);
        publishQueueChanged(spaceId);
        stopSpaceWatcherIfIdle(spaceId);
        return;
      }

      const holdingRun = await findHoldingRun(actor, target.threadId);
      if (holdingRun) return;

      const newestTerminal = await runAsTenant(actor, () =>
        deps.prisma.run.findFirst({
          where: {
            threadId: target.threadId,
            trigger: { notIn: [...BACKGROUND_RUN_TRIGGERS] },
            status: { in: ["completed", "failed", "cancelled"] },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true, status: true, completedAt: true },
        }),
      );
      if (
        newestTerminal?.status === "failed" &&
        newestTerminal.id !== chat.lastSeenFailedRunId &&
        (newestTerminal.completedAt?.getTime() ?? 0) >=
          Math.max(chat.lastDispatchedAt, head.createdAt)
      ) {
        chat.paused = true;
        chat.lastSeenFailedRunId = newestTerminal.id;
        persistSpaceState(spaceId, state);
        publishQueueChanged(spaceId);
        return;
      }

      chat.items = chat.items.slice(1);
      chat.lastDispatchedAt = Date.now();
      persistSpaceState(spaceId, state);
      publishQueueChanged(spaceId);

      try {
        await runAsTenant(actor, () => deps.dispatchMessage(actor, target, head));
      } catch (error) {
        getLogger().warn("shared composer queue failed to dispatch queued message", {
          spaceId,
          chatKey,
          itemId: head.id,
          error,
        });
        chat.items = [head, ...chat.items];
        chat.paused = true;
        persistSpaceState(spaceId, state);
        publishQueueChanged(spaceId);
      } finally {
        stopSpaceWatcherIfIdle(spaceId);
      }
    });
  };

  const drainSpace = async (spaceId: string): Promise<void> => {
    const state = readSpaceState(spaceId);
    const activeChatKeys = Object.entries(state.chats)
      .filter(([, chat]) => chat.items.length > 0 && !chat.paused)
      .map(([chatKey]) => chatKey);
    await Promise.all(activeChatKeys.map((chatKey) => drainChat(spaceId, chatKey)));
  };

  const ensureSpaceWatcher = (spaceId: string): void => {
    if (closed || !deps.events.followSpaceChanges || spaceWatchers.has(spaceId)) return;
    if (!spaceHasQueuedItems(spaceId)) return;
    const controller = new AbortController();
    spaceWatchers.set(spaceId, controller);
    void (async () => {
      let seenInitialRuns = false;
      try {
        for await (const kind of deps.events.followSpaceChanges!(spaceId, controller.signal)) {
          if (controller.signal.aborted || closed) break;
          if (kind !== "runs") continue;
          // followSpaceChanges yields each kind once on initial attach.
          if (!seenInitialRuns) {
            seenInitialRuns = true;
            await drainSpace(spaceId);
            continue;
          }
          await drainSpace(spaceId);
        }
      } catch (error) {
        if (!controller.signal.aborted && !closed) {
          getLogger().warn("shared composer queue watcher stopped", { spaceId, error });
        }
      } finally {
        if (spaceWatchers.get(spaceId) === controller) {
          spaceWatchers.delete(spaceId);
        }
      }
    })();
  };

  const resumePersistedQueues = () => {
    try {
      for (const entry of readdirSync(storageDir)) {
        if (!entry.endsWith(".json")) continue;
        try {
          const raw = readFileSync(join(storageDir, entry), "utf8");
          const parsed = JSON.parse(raw) as Partial<PersistedSpaceFile>;
          if (
            parsed &&
            typeof parsed.spaceId === "string" &&
            parsed.chats &&
            Object.values(parsed.chats).some(
              (chat) => Array.isArray(chat?.items) && chat.items.length > 0,
            )
          ) {
            readSpaceState(parsed.spaceId);
            ensureSpaceWatcher(parsed.spaceId);
          }
        } catch {
          // Ignore malformed persisted queue files on startup.
        }
      }
    } catch {
      // Directory scan is best-effort.
    }
  };

  if (deps.watchPersistedOnStart ?? !process.env.VITEST) {
    resumePersistedQueues();
  }

  return {
    async list(actor, input) {
      const target = await resolveTarget(actor, input);
      const chatKey = chatKeyOf(target);
      return withChatLock(actor.spaceId, chatKey, async () => {
        const state = readSpaceState(actor.spaceId);
        const chat = state.chats[chatKey] ?? {
          target: toTargetInput(target),
          paused: false,
          items: [],
          lastDispatchedAt: 0,
          lastSeenFailedRunId: null,
        };
        return buildSnapshot(actor, target, chat);
      });
    },

    async enqueue(actor, input) {
      const target = await resolveTarget(actor, input);
      const chatKey = chatKeyOf(target);
      const author = await resolveAuthor(actor);
      let shouldDrain = false;

      const snapshot = await withChatLock(actor.spaceId, chatKey, async () => {
        const state = readSpaceState(actor.spaceId);
        const chat = getOrCreateChat(state, chatKey, toTargetInput(target));
        if (chat.items.some((item) => item.clientNonce === input.clientNonce)) {
          return buildSnapshot(actor, target, chat);
        }
        const entry: SharedQueuedMessage = {
          id: newClientId(),
          displayText: input.displayText,
          payloadText: input.payloadText,
          mentions: input.mentions ?? [],
          clientNonce: input.clientNonce,
          ...(input.imageHandling ? { imageHandling: input.imageHandling } : {}),
          contextLabels: input.contextLabels ?? [],
          artifactIds: input.artifactIds ?? [],
          fileNames: input.fileNames ?? [],
          ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
          ...(input.replyQuote ? { replyQuote: input.replyQuote } : {}),
          author,
          createdAt: Date.now(),
        };
        chat.items = [...chat.items, entry];
        const holdingRun = await findHoldingRun(actor, target.threadId);
        if (holdingRun && chat.paused) {
          chat.paused = false;
        }
        if (!holdingRun && !chat.paused) {
          shouldDrain = true;
        }
        persistSpaceState(actor.spaceId, state);
        ensureSpaceWatcher(actor.spaceId);
        publishQueueChanged(actor.spaceId);
        return buildSnapshot(actor, target, chat);
      });

      if (shouldDrain) {
        void drainChat(actor.spaceId, chatKey);
      }
      return snapshot;
    },

    async updateText(actor, input) {
      const target = await resolveTarget(actor, input);
      const chatKey = chatKeyOf(target);
      return withChatLock(actor.spaceId, chatKey, async () => {
        const state = readSpaceState(actor.spaceId);
        const chat = getOrCreateChat(state, chatKey, toTargetInput(target));
        const idx = chat.items.findIndex((item) => item.id === input.itemId);
        if (idx < 0) throw new SharedQueueHttpError(404, "Queued message not found");
        const existing = chat.items[idx]!;
        if (existing.author.id !== actor.userId) {
          throw new SharedQueueHttpError(403, "You can only edit your own queued messages");
        }
        const trimmed = input.displayText.trim();
        if (!trimmed) throw new SharedQueueHttpError(400, "Message text cannot be empty");
        const updated: SharedQueuedMessage = {
          ...existing,
          displayText: trimmed,
          payloadText: updatedPayloadText(existing.payloadText, trimmed),
        };
        chat.items = chat.items.map((item, i) => (i === idx ? updated : item));
        persistSpaceState(actor.spaceId, state);
        publishQueueChanged(actor.spaceId);
        return buildSnapshot(actor, target, chat);
      });
    },

    async remove(actor, input) {
      const target = await resolveTarget(actor, input);
      const chatKey = chatKeyOf(target);
      const isOwner = await resolveIsOwner(actor);
      return withChatLock(actor.spaceId, chatKey, async () => {
        const state = readSpaceState(actor.spaceId);
        const chat = getOrCreateChat(state, chatKey, toTargetInput(target));
        const idx = chat.items.findIndex((item) => item.id === input.itemId);
        if (idx < 0) throw new SharedQueueHttpError(404, "Queued message not found");
        const existing = chat.items[idx]!;
        if (existing.author.id !== actor.userId && !isOwner) {
          throw new SharedQueueHttpError(403, "You can only remove your own queued messages");
        }
        chat.items = [...chat.items.slice(0, idx), ...chat.items.slice(idx + 1)];
        if (chat.items.length === 0) chat.paused = false;
        persistSpaceState(actor.spaceId, state);
        stopSpaceWatcherIfIdle(actor.spaceId);
        publishQueueChanged(actor.spaceId);
        return buildSnapshot(actor, target, chat, isOwner);
      });
    },

    async reorder(actor, input) {
      const target = await resolveTarget(actor, input);
      const chatKey = chatKeyOf(target);
      const isOwner = await resolveIsOwner(actor);
      return withChatLock(actor.spaceId, chatKey, async () => {
        const state = readSpaceState(actor.spaceId);
        const chat = getOrCreateChat(state, chatKey, toTargetInput(target));
        if (input.fromId === input.toId) return buildSnapshot(actor, target, chat, isOwner);
        const fromIdx = chat.items.findIndex((item) => item.id === input.fromId);
        const toIdx = chat.items.findIndex((item) => item.id === input.toId);
        if (fromIdx < 0 || toIdx < 0) {
          throw new SharedQueueHttpError(404, "Queued message not found");
        }
        const moving = chat.items[fromIdx]!;
        if (!isOwner) {
          if (moving.author.id !== actor.userId) {
            throw new SharedQueueHttpError(403, "You can only reorder your own queued messages");
          }
          // Non-owners cannot jump ahead of teammates' earlier queued items.
          if (fromIdx > toIdx) {
            const crossesTeammate = chat.items
              .slice(toIdx, fromIdx)
              .some((item) => item.author.id !== actor.userId);
            if (crossesTeammate) {
              throw new SharedQueueHttpError(
                403,
                "Cannot move your message ahead of another member's queued message",
              );
            }
          }
        }
        const next = [...chat.items];
        const [removed] = next.splice(fromIdx, 1);
        if (removed) next.splice(toIdx, 0, removed);
        chat.items = next;
        persistSpaceState(actor.spaceId, state);
        publishQueueChanged(actor.spaceId);
        return buildSnapshot(actor, target, chat, isOwner);
      });
    },

    async clear(actor, input) {
      const target = await resolveTarget(actor, input);
      const chatKey = chatKeyOf(target);
      const isOwner = await resolveIsOwner(actor);
      if (input.scope === "all" && !isOwner) {
        throw new SharedQueueHttpError(403, "Only space owners can clear another member's queue");
      }
      return withChatLock(actor.spaceId, chatKey, async () => {
        const state = readSpaceState(actor.spaceId);
        const chat = getOrCreateChat(state, chatKey, toTargetInput(target));
        chat.items =
          input.scope === "all" ? [] : chat.items.filter((item) => item.author.id !== actor.userId);
        if (chat.items.length === 0) chat.paused = false;
        persistSpaceState(actor.spaceId, state);
        stopSpaceWatcherIfIdle(actor.spaceId);
        publishQueueChanged(actor.spaceId);
        return buildSnapshot(actor, target, chat, isOwner);
      });
    },

    async setPaused(actor, input) {
      const target = await resolveTarget(actor, input);
      const chatKey = chatKeyOf(target);
      let shouldDrain = false;
      const snapshot = await withChatLock(actor.spaceId, chatKey, async () => {
        const state = readSpaceState(actor.spaceId);
        const chat = getOrCreateChat(state, chatKey, toTargetInput(target));
        chat.paused = input.paused && chat.items.length > 0;
        if (!chat.paused && chat.items.length > 0) {
          const holdingRun = await findHoldingRun(actor, target.threadId);
          if (!holdingRun) shouldDrain = true;
        }
        persistSpaceState(actor.spaceId, state);
        publishQueueChanged(actor.spaceId);
        return buildSnapshot(actor, target, chat);
      });
      if (shouldDrain) {
        void drainChat(actor.spaceId, chatKey);
      }
      return snapshot;
    },

    async sendNow(actor, input) {
      const target = await resolveTarget(actor, input);
      const chatKey = chatKeyOf(target);
      return withChatLock(actor.spaceId, chatKey, async () => {
        const state = readSpaceState(actor.spaceId);
        const chat = getOrCreateChat(state, chatKey, toTargetInput(target));
        const idx = chat.items.findIndex((item) => item.id === input.itemId);
        if (idx < 0) throw new SharedQueueHttpError(404, "Queued message not found");
        const item = chat.items[idx]!;
        if (item.author.id !== actor.userId) {
          throw new SharedQueueHttpError(403, "You can only send your own queued messages now");
        }
        const activeRuns = await runAsTenant(actor, () =>
          deps.prisma.run.findMany({
            where: {
              threadId: target.threadId,
              status: { in: [...ACTIVE_RUN_STATUSES] },
              trigger: { notIn: [...BACKGROUND_RUN_TRIGGERS] },
            },
            select: { id: true, userId: true },
          }),
        );
        const blockingTeammateRun = activeRuns.find((run) => run.userId !== actor.userId);
        if (blockingTeammateRun) {
          throw new SharedQueueHttpError(
            409,
            "Another member's task is currently running in this chat",
          );
        }
        if (activeRuns.length > 0) {
          await runAsTenant(actor, () => deps.stopChatRuns(actor, target));
        }
        chat.items = [...chat.items.slice(0, idx), ...chat.items.slice(idx + 1)];
        chat.lastDispatchedAt = Date.now();
        persistSpaceState(actor.spaceId, state);
        publishQueueChanged(actor.spaceId);
        try {
          await runAsTenant(actor, () => deps.dispatchMessage(actor, target, item));
        } catch (error) {
          chat.items = [item, ...chat.items.filter((candidate) => candidate.id !== item.id)];
          chat.paused = true;
          persistSpaceState(actor.spaceId, state);
          publishQueueChanged(actor.spaceId);
          throw error;
        } finally {
          stopSpaceWatcherIfIdle(actor.spaceId);
        }
        return buildSnapshot(actor, target, chat);
      });
    },

    close() {
      closed = true;
      for (const controller of spaceWatchers.values()) {
        controller.abort();
      }
      spaceWatchers.clear();
    },
  };
}
