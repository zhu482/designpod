import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import type {
  LoomHabitDecisionInput,
  LoomHabitStyleRuleUpsertInput,
  LoomHabitSynthesizeInput,
  LoomHabitToolboxActionInput,
  LoomHabitVisualBoardUpsertInput,
} from "@designpod/canvas-contracts/habits";
import { pickLoomText, resolveRequestLocale } from "@designpod/studio-engine";
import type {
  LoomBotHabitSkillSignal,
  LoomBotHabitsContext,
  LoomBotHabitUserMessage,
  LoomHabitSynthesisProposals,
} from "@designpod/studio-engine/bot-habits";
import {
  buildRulesHabitsAiPrompt,
  buildVisualHabitsAiPrompt,
  LoomBotHabitsError,
  LoomBotHabitsStore,
  parseRulesHabitsAiJson,
  parseVisualHabitsAiJson,
  sanitizeUserMessageForHabits,
} from "@designpod/studio-engine/bot-habits";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
import type { Actor } from "@designpod/contracts";
import type { PrismaClient } from "@designpod/db";
import { personalOrOrganizationItemIn, runAsTenant } from "@designpod/db";
import type { Context, Hono } from "hono";

export type LoomBotHabitsAiRunner = (
  scope: { userId: string; spaceId: string },
  prompt: string,
  imagePaths?: readonly string[],
  options?: {
    agentId?: string | undefined;
    maxTokens?: number | undefined;
    timeoutMs?: number | undefined;
  },
) => Promise<string>;

export interface MountLoomBotHabitsRoutesDeps {
  readonly engineDataRoot: string;
  readonly requireActor: (c: Context) => Promise<Actor | null>;
  readonly getPersonalAssetStore: (spaceId: string) => LoomPersonalAssetStore;
  readonly getDisabledSkillsForBot: (spaceId: string, botId: string) => readonly string[];
  readonly prisma?: PrismaClient;
  readonly runPrompt?: LoomBotHabitsAiRunner;
}

function sanitizeBotId(raw: string | undefined): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || trimmed === "." || trimmed === "..") return null;
  if (!/^[a-zA-Z0-9._-]{1,128}$/.test(trimmed)) return null;
  return trimmed;
}

function extractTextFromBlocks(blocks: unknown): string {
  if (!Array.isArray(blocks)) return "";
  const parts: string[] = [];
  for (const item of blocks) {
    if (!item || typeof item !== "object") continue;
    const rec = item as { kind?: unknown; text?: unknown };
    if (rec.kind === "text" && typeof rec.text === "string" && rec.text.trim()) {
      parts.push(rec.text.trim());
    }
  }
  return parts.join("\n").trim();
}

export interface ExtractedBotToolSignals {
  readonly skills: Map<string, { label: string; count: number; lastUsedAt: number | null }>;
  readonly inferredExportFormat: string | null;
}

/**
 * Extracts real skill invocations (`skill_read`) and dominant artifact output format
 * from bot message `toolHistory` JSON records.
 */
export function extractBotToolHistorySignals(
  botMessages: ReadonlyArray<{ toolHistory?: string | null; createdAt?: Date | number | null }>,
  disabledSkills?: ReadonlySet<string>,
): ExtractedBotToolSignals {
  const skills = new Map<string, { label: string; count: number; lastUsedAt: number | null }>();
  const formatCounts = new Map<string, number>();

  const bumpFormat = (fmt: string, weight = 1) => {
    formatCounts.set(fmt, (formatCounts.get(fmt) ?? 0) + weight);
  };

  for (const msg of botMessages) {
    if (typeof msg.toolHistory !== "string" || !msg.toolHistory.trim()) continue;
    const at =
      msg.createdAt instanceof Date
        ? msg.createdAt.getTime()
        : typeof msg.createdAt === "number"
          ? msg.createdAt
          : null;
    let parsed: {
      steps?: Array<{
        tool?: string;
        calls?: Array<{ arguments?: string }>;
      }>;
    };
    try {
      parsed = JSON.parse(msg.toolHistory) as typeof parsed;
    } catch {
      continue;
    }

    for (const step of parsed.steps ?? []) {
      const tool = typeof step.tool === "string" ? step.tool : "";
      const calls = Array.isArray(step.calls) ? step.calls : [];
      if (tool === "skill_read") {
        for (const call of calls) {
          if (typeof call.arguments !== "string") continue;
          try {
            const args = JSON.parse(call.arguments) as { name?: unknown; skillId?: unknown };
            const name =
              typeof args.name === "string" && args.name.trim()
                ? args.name.trim()
                : typeof args.skillId === "string" && args.skillId.trim()
                  ? args.skillId.trim()
                  : "";
            if (!name || disabledSkills?.has(name)) continue;
            const prev = skills.get(name);
            skills.set(name, {
              label: name,
              count: (prev?.count ?? 0) + 1,
              lastUsedAt: Math.max(prev?.lastUsedAt ?? 0, at ?? 0) || null,
            });
          } catch {
            // Skip malformed tool args
          }
        }
      } else if (tool === "loom_generate_media") {
        for (const call of calls) {
          let kind = "image";
          if (typeof call.arguments === "string") {
            try {
              const args = JSON.parse(call.arguments) as { kind?: unknown };
              if (args.kind === "video") kind = "video";
            } catch {
              // default image
            }
          }
          if (kind === "image") bumpFormat("PNG", 1);
        }
      } else if (tool === "loom_generate_artifact") {
        for (const call of calls) {
          let fmt = "HTML";
          if (typeof call.arguments === "string") {
            try {
              const args = JSON.parse(call.arguments) as { format?: unknown; outputPath?: unknown };
              const outPath =
                typeof args.outputPath === "string" ? args.outputPath.toLowerCase() : "";
              if (args.format === "presentation" || outPath.includes("presentations/")) {
                fmt = "PPTX";
              }
            } catch {
              // default HTML
            }
          }
          bumpFormat(fmt, 1);
        }
      } else if (tool === "loom_write_file") {
        for (const call of calls) {
          if (typeof call.arguments !== "string") continue;
          try {
            const args = JSON.parse(call.arguments) as { path?: unknown };
            const p = typeof args.path === "string" ? args.path.toLowerCase() : "";
            if (p.includes("presentations/")) bumpFormat("PPTX", 1);
            else if (p.endsWith(".html") || p.endsWith(".htm")) bumpFormat("HTML", 1);
            else if (p.endsWith(".md") || p.endsWith(".docx")) bumpFormat("DOCX", 1);
          } catch {
            // ignore
          }
        }
      }
    }
  }

  const topFormat = [...formatCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  const inferredExportFormat = topFormat && topFormat[1] >= 2 ? topFormat[0] : null;
  return { skills, inferredExportFormat };
}

export function mountLoomBotHabitsRoutes(app: Hono, deps: MountLoomBotHabitsRoutesDeps): void {
  const store = new LoomBotHabitsStore(deps.engineDataRoot);

  async function buildContext(actor: Actor, botId: string): Promise<LoomBotHabitsContext> {
    const assetStore = deps.getPersonalAssetStore(actor.spaceId);
    const assets = assetStore.list();
    const assetUseCounts = assetStore.listUseCountsForAgent(botId);
    const disabledSet = new Set(deps.getDisabledSkillsForBot(actor.spaceId, botId));
    const skillSignals: LoomBotHabitSkillSignal[] = [];
    const recentMessages: LoomBotHabitUserMessage[] = [];
    let inferredExportFormat: string | null = null;

    if (deps.prisma) {
      const prisma = deps.prisma;
      const skillUsage = new Map<
        string,
        { label: string; count: number; lastUsedAt: number | null }
      >();
      let botThreadId: string | null = null;

      // 1. Recent user messages in this bot's conversation thread (isolated so skill query never blocks it)
      try {
        await runAsTenant({ userId: actor.userId, spaceId: actor.spaceId }, async () => {
          const thread = await prisma.thread.findFirst({
            where: { spaceId: actor.spaceId, botId },
            select: { id: true },
          });
          if (!thread) return;
          botThreadId = thread.id;
          const messages = await prisma.message.findMany({
            where: { threadId: thread.id, role: "user" },
            orderBy: { seq: "desc" },
            take: 60,
            select: { id: true, blocks: true, createdAt: true },
          });
          for (const msg of messages) {
            const text = extractTextFromBlocks(msg.blocks);
            if (!text) continue;
            // Strip synthetic Loom hidden context and system prompt wrappers before scanning user intent.
            const cleaned = sanitizeUserMessageForHabits(text);
            if (!cleaned) continue;
            const at = msg.createdAt.getTime();
            recentMessages.push({
              id: msg.id,
              content: cleaned.slice(0, 800),
              createdAt: at,
            });
            // Capture explicit @skill mentions in user prompts as real usage signals.
            for (const match of cleaned.matchAll(/@([a-zA-Z0-9][a-zA-Z0-9._-]{1,63})/g)) {
              const name = match[1];
              if (!name || disabledSet.has(name)) continue;
              const prev = skillUsage.get(name);
              skillUsage.set(name, {
                label: name,
                count: (prev?.count ?? 0) + 1,
                lastUsedAt: Math.max(prev?.lastUsedAt ?? 0, at) || null,
              });
            }
          }
        });
      } catch {
        // Non-fatal: habits remain usable even if message history query fails.
      }

      // 2. Real bot execution history (`toolHistory` -> `skill_read` calls & output format inference)
      if (botThreadId) {
        try {
          await runAsTenant({ userId: actor.userId, spaceId: actor.spaceId }, async () => {
            const botMessages = await prisma.message.findMany({
              where: { threadId: botThreadId!, role: "bot", toolHistory: { not: null } },
              orderBy: { seq: "desc" },
              take: 80,
              select: { toolHistory: true, createdAt: true },
            });
            const extracted = extractBotToolHistorySignals(botMessages, disabledSet);
            inferredExportFormat = extracted.inferredExportFormat;
            for (const [id, entry] of extracted.skills.entries()) {
              const prev = skillUsage.get(id);
              skillUsage.set(id, {
                label: entry.label,
                count: (prev?.count ?? 0) + entry.count,
                lastUsedAt: Math.max(prev?.lastUsedAt ?? 0, entry.lastUsedAt ?? 0) || null,
              });
            }
          });
        } catch {
          // Non-fatal: toolHistory scan is optional.
        }
      }

      // 3. Enabled custom/space skills for this bot
      try {
        await runAsTenant({ userId: actor.userId, spaceId: actor.spaceId }, async () => {
          const skills = await prisma.agentSkill.findMany({
            where: personalOrOrganizationItemIn(actor),
            select: { id: true, name: true, updatedAt: true },
            take: 80,
          });
          for (const skill of skills) {
            if (disabledSet.has(skill.name)) continue;
            const prev = skillUsage.get(skill.name);
            skillUsage.set(skill.name, {
              label: skill.name,
              count: (prev?.count ?? 0) + 1,
              lastUsedAt: Math.max(prev?.lastUsedAt ?? 0, skill.updatedAt?.getTime() ?? 0) || null,
            });
          }
        });
      } catch {
        // Non-fatal: skill metadata lookup is optional.
      }

      for (const [id, entry] of skillUsage.entries()) {
        skillSignals.push({
          id,
          label: entry.label,
          useCount: entry.count,
          lastUsedAt: entry.lastUsedAt,
        });
      }
    }

    return {
      assets,
      skillSignals,
      assetUseCounts,
      recentMessages,
      inferredExportFormat,
    };
  }

  const handle =
    (fn: (c: Context, actor: Actor, botId: string) => Promise<Response>) =>
    async (c: Context): Promise<Response> => {
      const actor = await deps.requireActor(c);
      if (!actor) return c.json({ ok: false, error: "Unauthorized" }, 401);
      const botId = sanitizeBotId(c.req.param("botId"));
      if (!botId) return c.json({ ok: false, error: "Invalid botId" }, 400);
      try {
        return await fn(c, actor, botId);
      } catch (error) {
        if (error instanceof LoomBotHabitsError) {
          return c.json({ ok: false, code: error.code, error: error.message }, error.status as 400);
        }
        const locale = resolveRequestLocale(c.req.raw.headers);
        return c.json(
          {
            ok: false,
            error:
              error instanceof Error
                ? error.message
                : pickLoomText(locale, "创作习惯请求失败", "Creative habits request failed"),
          },
          500,
        );
      }
    };

  app.get(
    "/api/loom/bots/:botId/habits",
    handle(async (c, actor, botId) => {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const ctx = await buildContext(actor, botId);
      store.syncObservedToolbox(actor.spaceId, botId, ctx);
      const overview = store.overview(actor.spaceId, botId, ctx, locale);
      return c.json({ ok: true, overview });
    }),
  );

  app.get(
    "/api/loom/bots/:botId/habits/certified-images",
    handle(async (c, actor) => {
      const assetStore = deps.getPersonalAssetStore(actor.spaceId);
      const images = store.listCertifiedImages(assetStore.list());
      return c.json({ ok: true, images });
    }),
  );

  app.post(
    "/api/loom/bots/:botId/habits/toolbox",
    handle(async (c, actor, botId) => {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const body = (await c.req.json().catch(() => ({}))) as LoomHabitToolboxActionInput;
      const ctx = await buildContext(actor, botId);
      const overview = store.updateToolbox(actor.spaceId, botId, body, ctx, locale);
      return c.json({ ok: true, overview });
    }),
  );

  app.post(
    "/api/loom/bots/:botId/habits/visual-boards",
    handle(async (c, actor, botId) => {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const body = (await c.req.json().catch(() => ({}))) as LoomHabitVisualBoardUpsertInput;
      const ctx = await buildContext(actor, botId);
      const overview = store.upsertVisualBoard(actor.spaceId, botId, body, ctx, locale);
      return c.json({ ok: true, overview });
    }),
  );

  app.post(
    "/api/loom/bots/:botId/habits/visual-boards/:boardId/decision",
    handle(async (c, actor, botId) => {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const boardId = (c.req.param("boardId") ?? "").trim();
      const body = (await c.req.json().catch(() => ({}))) as LoomHabitDecisionInput;
      const ctx = await buildContext(actor, botId);
      const overview = store.decideVisualBoard(actor.spaceId, botId, boardId, body, ctx, locale);
      return c.json({ ok: true, overview });
    }),
  );

  app.delete(
    "/api/loom/bots/:botId/habits/visual-boards/:boardId",
    handle(async (c, actor, botId) => {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const boardId = (c.req.param("boardId") ?? "").trim();
      const ctx = await buildContext(actor, botId);
      const overview = store.deleteVisualBoard(actor.spaceId, botId, boardId, ctx, locale);
      return c.json({ ok: true, overview });
    }),
  );

  app.post(
    "/api/loom/bots/:botId/habits/style-rules",
    handle(async (c, actor, botId) => {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const body = (await c.req.json().catch(() => ({}))) as LoomHabitStyleRuleUpsertInput;
      const ctx = await buildContext(actor, botId);
      const overview = store.upsertStyleRule(actor.spaceId, botId, body, ctx, locale);
      return c.json({ ok: true, overview });
    }),
  );

  app.post(
    "/api/loom/bots/:botId/habits/style-rules/:ruleId/decision",
    handle(async (c, actor, botId) => {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const ruleId = (c.req.param("ruleId") ?? "").trim();
      const body = (await c.req.json().catch(() => ({}))) as LoomHabitDecisionInput;
      const ctx = await buildContext(actor, botId);
      const overview = store.decideStyleRule(actor.spaceId, botId, ruleId, body, ctx, locale);
      return c.json({ ok: true, overview });
    }),
  );

  app.delete(
    "/api/loom/bots/:botId/habits/style-rules/:ruleId",
    handle(async (c, actor, botId) => {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const ruleId = (c.req.param("ruleId") ?? "").trim();
      const ctx = await buildContext(actor, botId);
      const overview = store.deleteStyleRule(actor.spaceId, botId, ruleId, ctx, locale);
      return c.json({ ok: true, overview });
    }),
  );

  app.post(
    "/api/loom/bots/:botId/habits/synthesize",
    handle(async (c, actor, botId) => {
      const body = (await c.req.json().catch(() => ({}))) as LoomHabitSynthesizeInput;
      const ctx = await buildContext(actor, botId);

      let aiProposals: LoomHabitSynthesisProposals | undefined;
      if (deps.runPrompt) {
        const includeVisual = body.includeVisual !== false;
        const includeRules = body.includeRules !== false;
        const known = store.getKnownScenesAndRules(actor.spaceId, botId);
        const proposals: {
          visualBoards?: ReturnType<typeof parseVisualHabitsAiJson>;
          styleRules?: ReturnType<typeof parseRulesHabitsAiJson>;
        } = {};

        const runVisualTask = async () => {
          if (!includeVisual) return;
          const assetStore = deps.getPersonalAssetStore(actor.spaceId);
          const candidateImgs = ctx.assets
            .filter((a) => !a.deletedAt && a.kind === "image" && a.versions.length > 0)
            .sort((a, b) => {
              const favDiff = Number(Boolean(b.favorite)) - Number(Boolean(a.favorite));
              if (favDiff !== 0) return favDiff;
              const ratingDiff = (b.rating ?? 0) - (a.rating ?? 0);
              if (ratingDiff !== 0) return ratingDiff;
              return b.updatedAt - a.updatedAt;
            })
            .slice(0, 6);

          if (candidateImgs.length === 0) return;

          let tmpDir: string | null = null;
          try {
            tmpDir = await mkdtemp(join(tmpdir(), "loom-habits-vis-"));
            const materializedImgs: typeof candidateImgs = [];
            const imagePaths: string[] = [];
            for (let i = 0; i < candidateImgs.length; i += 1) {
              const img = candidateImgs[i]!;
              try {
                const blob = assetStore.content(img.id);
                if (blob.bytes.byteLength === 0 || blob.bytes.byteLength > 8 * 1024 * 1024) {
                  continue;
                }
                const ext = extname(blob.version.filename) || ".png";
                const filePath = join(tmpDir, `img-${i + 1}${ext}`);
                await writeFile(filePath, blob.bytes);
                materializedImgs.push(img);
                imagePaths.push(filePath);
              } catch {
                // Skip unreadable asset blob
              }
            }
            if (materializedImgs.length > 0) {
              const prompt = buildVisualHabitsAiPrompt({
                images: materializedImgs,
                existingScenes: known.existingScenes,
              });
              const raw = await deps.runPrompt!(
                { userId: actor.userId, spaceId: actor.spaceId },
                prompt,
                imagePaths,
                { agentId: botId, maxTokens: 1600 },
              );
              const parsed = parseVisualHabitsAiJson(raw);
              if (parsed.length > 0) {
                proposals.visualBoards = parsed;
              }
            }
          } catch {
            // Non-fatal: fall back cleanly to deterministic visual clustering
          } finally {
            if (tmpDir) {
              await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
            }
          }
        };

        const runRulesTask = async () => {
          if (!includeRules || (ctx.recentMessages?.length ?? 0) === 0) return;
          try {
            const prompt = buildRulesHabitsAiPrompt({
              messages: ctx.recentMessages ?? [],
              existingRules: known.existingRules,
            });
            const raw = await deps.runPrompt!(
              { userId: actor.userId, spaceId: actor.spaceId },
              prompt,
              undefined,
              { agentId: botId, maxTokens: 1400 },
            );
            const parsed = parseRulesHabitsAiJson(raw);
            if (raw.includes('"rules"') || parsed.length > 0) {
              proposals.styleRules = parsed;
            }
          } catch {
            // Non-fatal: fall back cleanly to deterministic preference extraction
          }
        };

        await Promise.all([runVisualTask(), runRulesTask()]);

        if (proposals.visualBoards !== undefined || proposals.styleRules !== undefined) {
          aiProposals = proposals;
        }
      }

      const locale = resolveRequestLocale(c.req.raw.headers);
      const result = store.synthesize(actor.spaceId, botId, body, ctx, aiProposals, locale);
      return c.json({ ok: true, ...result });
    }),
  );
}
