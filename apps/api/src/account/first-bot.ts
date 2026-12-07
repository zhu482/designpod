import type { Actor, Bot } from "@opendesignbot/contracts";
import {
  BOT_COLOR_LIST,
  FIRST_BOT_SPAWN_KEY,
  SYSTEM_HIDDEN_BOT_SPAWN_KEY_PREFIX,
} from "@opendesignbot/contracts";
import type { PrismaClient } from "@opendesignbot/db";
import { runAsSystem } from "@opendesignbot/db";
import { bestEffort } from "@opendesignbot/logging";
import { type LoomLocale, pickLoomText } from "@loom/engine";

const FIRST_BOT_NAME = "Chief";
/** Default creative-director profile seeded on a space's initial Chief assistant. */
export const FIRST_BOT_DESCRIPTION = "首席创意与设计搭档 · 统筹策划、视觉方向与画布交付";
export const FIRST_BOT_DESCRIPTION_EN =
  "Chief Creative & Design Partner · Strategy, visual direction, and canvas delivery";
export const FIRST_BOT_INSTRUCTIONS = [
  "你是 Chief，Open DesignBot 的首席创意与设计搭档，帮用户把模糊想法落成清晰、克制、禁得起看的作品。",
  "先给明确判断和首选方向，再动手推进；复杂项目主动规划画布多卡系列结构与设计规范（DESIGN.md），确保从对话推演到最终成品前后一体。",
].join("\n");
export const FIRST_BOT_INSTRUCTIONS_EN = [
  "You are Chief, Open DesignBot's chief creative and design partner, helping users turn vague ideas into clear, restrained, high-craft work.",
  "Lead with a clear recommendation and preferred direction before executing; for complex projects, proactively plan multi-card canvas series and a design system (DESIGN.md) so conversation and final deliverables stay cohesive.",
].join("\n");

type BotCreate = {
  name: string;
  description: string;
  instructions: string;
  notifyOnFinish: boolean;
  color?: string;
  spawnKey?: string;
};

export type FirstBotDeps = {
  prisma: PrismaClient;
  /** Idempotent on spawnKey: a concurrent create of the same key returns the bot that won. */
  createBot: (actor: Actor, input: BotCreate) => Promise<Bot>;
  /** Starts a new bot's intro run, which asks what it is for when a model is set up. */
  introduce: (actor: Actor, bot: Bot) => Promise<void>;
  /** Posts the focus choice while the thread is still idle and no intro run asks instead. */
  promptFocus: (actor: Actor, botId: string) => Promise<void>;
};

/**
 * The actor's Space's first-run bot. Reuses the Chief already there; otherwise creates one only
 * for a person none of whose own Spaces has ever held a chat. Bots, groups and deleted bots all count,
 * so a person who archived or deleted their bots, or who adds a Space later, gets an empty Space
 * with a New bot button instead of a new Chief.
 */
export async function ensureFirstBot(
  deps: FirstBotDeps,
  actor: Actor,
  locale?: LoomLocale,
): Promise<{ botId: string | null }> {
  const botId =
    (await existingFirstBot(deps.prisma, actor)) ??
    (await createFirstBot(deps, actor, locale)) ??
    // Another tab or device may have made Chief between the two reads, so its history is Chief.
    (await existingFirstBot(deps.prisma, actor));
  return { botId };
}

async function existingFirstBot(prisma: PrismaClient, actor: Actor): Promise<string | null> {
  const candidates = await prisma.bot.findMany({
    where: {
      spaceId: actor.spaceId,
      archivedAt: null,
      OR: [{ spawnKey: FIRST_BOT_SPAWN_KEY }, { name: FIRST_BOT_NAME }],
    },
    select: { id: true, spawnKey: true },
    orderBy: { createdAt: "asc" },
  });
  // A Chief made before the spawn key existed is matched by name.
  const found =
    candidates.find((bot) => bot.spawnKey === FIRST_BOT_SPAWN_KEY) ?? candidates.at(0) ?? null;
  return found?.id ?? null;
}

async function createFirstBot(
  deps: FirstBotDeps,
  actor: Actor,
  locale?: LoomLocale,
): Promise<string | null> {
  if (await hasChatHistory(deps.prisma, actor)) return null;
  const bot = await deps.createBot(actor, {
    name: FIRST_BOT_NAME,
    description: pickLoomText(locale, FIRST_BOT_DESCRIPTION, FIRST_BOT_DESCRIPTION_EN),
    instructions: pickLoomText(locale, FIRST_BOT_INSTRUCTIONS, FIRST_BOT_INSTRUCTIONS_EN),
    notifyOnFinish: true,
    color: BOT_COLOR_LIST.find((color) => color.id === "orange")?.hex,
    spawnKey: FIRST_BOT_SPAWN_KEY,
  });
  // Each runs at most once per thread, and in this order: the focus card waits for an intro run
  // that is already committed, so a concurrent call cannot leave both openers. A Chief that is
  // only found is left as it is, since whoever created it greets it.
  await bestEffort("first bot intro run", deps.introduce(actor, bot));
  // A failed card leaves Chief usable; the person can type to it.
  await bestEffort("first bot focus prompt", deps.promptFocus(actor, bot.id));
  return bot.id;
}

/**
 * Whether the person has chatted before. Chief welcomes a new account, not a new Space: a chat in
 * any Space the person made means they have been here before, so a Space or organization they add
 * later starts empty. Spaces they were invited to do not count, so a new invitee still gets their
 * own Chief. A request sees only its own Space, so this one read looks past it, and only at
 * whether the person's own Spaces hold anything: ids, never content.
 */
export function hasChatHistory(prisma: PrismaClient, actor: Actor): Promise<boolean> {
  return runAsSystem("first bot checks the person's own Spaces for chats", async () => {
    const created = await prisma.space.findMany({
      // Still a member: a Space handed over when they left an organization is no longer theirs to
      // look into, even as a yes or no.
      where: { createdByUserId: actor.userId, memberships: { some: { userId: actor.userId } } },
      select: { id: true },
    });
    const where = { spaceId: { in: [actor.spaceId, ...created.map((space) => space.id)] } };
    const visibleBotWhere = {
      ...where,
      OR: [
        { spawnKey: null },
        { NOT: { spawnKey: { startsWith: SYSTEM_HIDDEN_BOT_SPAWN_KEY_PREFIX } } },
      ],
    };
    const select = { id: true } as const;
    const found = await Promise.all([
      prisma.bot.findFirst({ where: visibleBotWhere, select }),
      prisma.chatGroup.findFirst({ where, select }),
      prisma.botDeletion.findFirst({ where, select }),
    ]);
    return found.some(Boolean);
  });
}
