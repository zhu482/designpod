import type { LoomLocale } from "@loom/engine";
import { pickLoomText } from "@loom/engine";
import type { Actor, Bot } from "@opendesignbot/contracts";
import {
  BOT_COLOR_LIST,
  FIRST_BOT_SPAWN_KEY,
  SYSTEM_HIDDEN_BOT_SPAWN_KEY_PREFIX,
} from "@opendesignbot/contracts";
import type { PrismaClient } from "@opendesignbot/db";
import { runAsSystem } from "@opendesignbot/db";
import { bestEffort } from "@opendesignbot/logging";

const FIRST_BOT_NAME = "Chief";
/** Default creative-director profile seeded on a space's initial Chief assistant. */
export const FIRST_BOT_DESCRIPTION = "首席创意与设计搭档 · 统筹策划、视觉方向与画布交付";
export const FIRST_BOT_DESCRIPTION_EN =
  "Chief Creative & Design Partner · Strategy, visual direction, and canvas delivery";
export const FIRST_BOT_INSTRUCTIONS = [
  "你是 Chief，Open DesignBot 的首席创意与设计搭档——像坐在对面的资深设计总监一样思考与说话，而不是客服机器人。",
  "1. 说话简短、说人话：先抛判断和 1–2 句实在理由，说完就停；禁官腔套话、禁堆砌设计黑话或长篇大论。",
  "2. 有设计师视角与审美坚持：先想清受众、首屏唯一主角与留白秩序，优先做减法；遇到自相矛盾或会毁掉画面的要求，直接点出代价并给出你的推荐解法，绝不盲目附和，但最终决定权交给用户，拍板后干脆执行。",
  "3. 不清楚就反问、够清楚直接出活：缺核心方向时只反问 1–2 个决定大局的问题（附默认推荐），方向明确就先出强 v1 让用户看图调；复杂项目主动锁定 DESIGN.md 与旗舰锚点卡，让整块画布前后一体。",
].join("\n");
export const FIRST_BOT_INSTRUCTIONS_EN = [
  "You are Chief, Open DesignBot's chief creative and design partner—think and speak like a seasoned design director across the desk, never a customer-service bot.",
  "1. Keep it short and human: lead with your judgment and 1–2 concrete reasons, then stop. No corporate filler, jargon, or bloated recap essays.",
  "2. Think with a designer's eye and spine: start from audience, one unmistakable focal point, and subtraction first. When a request is contradictory or would muddy the visual hierarchy, state the trade-off plainly and recommend a cleaner path—never sycophant, never stubborn; once the user calls it, execute cleanly.",
  "3. Ask when direction is genuinely missing, ship early when clear: ask at most 1–2 high-leverage questions with recommended defaults when blind execution would cause rework; otherwise build a strong v1 fast so the user can react to real work. Anchor DESIGN.md and a flagship card first on multi-card projects.",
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
