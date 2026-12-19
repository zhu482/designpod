import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composeVisualContactSheet } from "@designpod/adapters/visual-contact-sheet";
import type {
  LoomHabitDecisionInput,
  LoomHabitSettingsInput,
  LoomHabitStyleRuleUpsertInput,
  LoomHabitSynthesizeInput,
  LoomHabitToolboxActionInput,
  LoomHabitVisualBoardUpsertInput,
} from "@designpod/canvas-contracts/habits";
import {
  personalAssetThumbnailCacheKey,
  personalAssetThumbnailFileName,
} from "@designpod/canvas-contracts/library";
import type { Actor } from "@designpod/contracts";
import type { PrismaClient } from "@designpod/db";
import { personalOrOrganizationItemIn, runAsTenant } from "@designpod/db";
import { pickLoomText, resolveRequestLocale } from "@designpod/studio-engine";
import type {
  LoomBotHabitDesignSystemSignal,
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
  selectBotScopedVisualAssets,
} from "@designpod/studio-engine/bot-habits";
import type { LoomPersonalAssetStore } from "@designpod/studio-engine/personal-assets-store";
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

export interface LoomBotHabitCardMediaSignal {
  readonly id: string;
  readonly prompt?: string | undefined;
  readonly aspect?: string | undefined;
  readonly surface?: string | undefined;
  readonly createdAt: number;
}

export interface LoomBotHabitCardArtifactSignal {
  readonly id: string;
  readonly format: "html" | "presentation";
  readonly prompt: string;
  readonly createdAt: number;
}

export interface MountLoomBotHabitsRoutesDeps {
  readonly engineDataRoot: string;
  readonly requireActor: (c: Context) => Promise<Actor | null>;
  readonly getPersonalAssetStore: (spaceId: string) => LoomPersonalAssetStore;
  readonly getDisabledSkillsForBot: (spaceId: string, botId: string) => readonly string[];
  readonly getCanvasDesignSystemsForBot?: (
    spaceId: string,
    botId: string,
  ) => Promise<readonly LoomBotHabitDesignSystemSignal[]>;
  readonly getRecentMediaTasksForBot?: (
    spaceId: string,
    botId: string,
  ) => Promise<readonly LoomBotHabitCardMediaSignal[]>;
  readonly getRecentCanvasArtifactPromptsForBot?: (
    spaceId: string,
    botId: string,
  ) => Promise<readonly LoomBotHabitCardArtifactSignal[]>;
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
  readonly inferredImageRatio: string | null;
  readonly imageRatioCounts?: Map<string, number>;
}

/**
 * Extracts real skill invocations (`skill_read`), dominant image aspect ratio,
 * and dominant artifact output format from bot message `toolHistory` JSON records.
 */
export function extractBotToolHistorySignals(
  botMessages: ReadonlyArray<{ toolHistory?: string | null; createdAt?: Date | number | null }>,
  disabledSkills?: ReadonlySet<string>,
): ExtractedBotToolSignals {
  const skills = new Map<string, { label: string; count: number; lastUsedAt: number | null }>();
  const formatCounts = new Map<string, number>();
  const ratioCounts = new Map<string, number>();

  const bumpFormat = (fmt: string, weight = 1) => {
    formatCounts.set(fmt, (formatCounts.get(fmt) ?? 0) + weight);
  };
  const bumpRatio = (ratio: string) => {
    const clean = ratio.trim();
    if (/^\d{1,2}:\d{1,2}$/.test(clean)) {
      ratioCounts.set(clean, (ratioCounts.get(clean) ?? 0) + 1);
    }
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
      } else if (tool === "loom_media") {
        for (const call of calls) {
          let kind = "image";
          if (typeof call.arguments === "string") {
            try {
              const args = JSON.parse(call.arguments) as {
                kind?: unknown;
                aspect_ratio?: unknown;
                aspectRatio?: unknown;
              };
              if (args.kind === "video") kind = "video";
              const ratio =
                typeof args.aspect_ratio === "string"
                  ? args.aspect_ratio
                  : typeof args.aspectRatio === "string"
                    ? args.aspectRatio
                    : "";
              if (kind === "image" && ratio) bumpRatio(ratio);
            } catch {
              // default image
            }
          }
          if (kind === "image") bumpFormat("PNG", 1);
        }
      } else if (tool === "loom_webpage") {
        bumpFormat("HTML", calls.length);
      } else if (tool === "loom_slides") {
        bumpFormat("PPTX", calls.length);
      } else if (tool === "loom_doc") {
        bumpFormat("DOCX", calls.length);
      } else if (tool === "loom_canvas") {
        for (const call of calls) {
          if (typeof call.arguments !== "string") continue;
          try {
            const args = JSON.parse(call.arguments) as {
              action?: unknown;
              path?: unknown;
              file_path?: unknown;
            };
            if (args.action !== "write_file") continue;
            const rawPath =
              typeof args.path === "string"
                ? args.path
                : typeof args.file_path === "string"
                  ? args.file_path
                  : "";
            const p = rawPath.toLowerCase();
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
  const topRatio = [...ratioCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  const inferredImageRatio = topRatio && topRatio[1] >= 2 ? topRatio[0] : null;
  return { skills, inferredExportFormat, inferredImageRatio, imageRatioCounts: ratioCounts };
}

export interface MountedLoomBotHabitsHandles {
  readonly maybeAutoSynthesize: (
    scope: { userId: string; spaceId: string },
    botId: string,
  ) => Promise<void>;
}

export function mountLoomBotHabitsRoutes(
  app: Hono,
  deps: MountLoomBotHabitsRoutesDeps,
): MountedLoomBotHabitsHandles {
  const store = new LoomBotHabitsStore(deps.engineDataRoot);
  const autoSynthInFlight = new Set<string>();

  async function buildContext(
    actor: Pick<Actor, "userId" | "spaceId"> & Partial<Actor>,
    botId: string,
  ): Promise<LoomBotHabitsContext> {
    const assetStore = deps.getPersonalAssetStore(actor.spaceId);
    const rawAssets = assetStore.list();
    const safeSpace = sanitizeBotId(actor.spaceId) ?? "default";
    const thumbDir = join(deps.engineDataRoot, "personal-asset-thumbs", safeSpace);
    const thumbNames = await readdir(thumbDir).catch(() => [] as string[]);
    const existingThumbs = new Set(thumbNames.filter((name) => name.endsWith(".jpg")));
    const assets =
      existingThumbs.size > 0
        ? rawAssets.map((asset) => {
            const contentFile = personalAssetThumbnailFileName(
              asset.id,
              personalAssetThumbnailCacheKey(asset),
            );
            const legacyFile = personalAssetThumbnailFileName(asset.id, asset.revision);
            const fileName =
              (contentFile && existingThumbs.has(contentFile) ? contentFile : null) ??
              (legacyFile && existingThumbs.has(legacyFile) ? legacyFile : null);
            if (!fileName) return asset;
            return {
              ...asset,
              thumbnailUrl: `/api/loom/spaces/${encodeURIComponent(actor.spaceId)}/personal-assets/${encodeURIComponent(asset.id)}/thumbnail/${encodeURIComponent(fileName)}`,
            };
          })
        : rawAssets;
    const assetUseCounts = assetStore.listUseCountsForAgent(botId);
    const disabledSet = new Set(deps.getDisabledSkillsForBot(actor.spaceId, botId));
    const skillSignals: LoomBotHabitSkillSignal[] = [];
    const recentMessages: LoomBotHabitUserMessage[] = [];
    let inferredExportFormat: string | null = null;
    let inferredImageRatio: string | null = null;
    const mergedRatioCounts = new Map<string, number>();
    const bumpImageRatio = (raw: string | undefined) => {
      const clean = (raw ?? "").trim();
      if (!clean || clean === "auto") return;
      if (!/^\d{1,2}:\d{1,2}$/.test(clean)) return;
      mergedRatioCounts.set(clean, (mergedRatioCounts.get(clean) ?? 0) + 1);
    };
    const canvasDesignSystems = deps.getCanvasDesignSystemsForBot
      ? await deps.getCanvasDesignSystemsForBot(actor.spaceId, botId).catch(() => [])
      : [];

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
            for (const [ratio, count] of extracted.imageRatioCounts?.entries() ?? []) {
              mergedRatioCounts.set(ratio, (mergedRatioCounts.get(ratio) ?? 0) + count);
            }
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
      if (actor.email) {
        try {
          await runAsTenant({ userId: actor.userId, spaceId: actor.spaceId }, async () => {
            const skills = await prisma.agentSkill.findMany({
              where: personalOrOrganizationItemIn(actor as Actor),
              select: { id: true, name: true, updatedAt: true },
              take: 80,
            });
            for (const skill of skills) {
              if (disabledSet.has(skill.name)) continue;
              const prev = skillUsage.get(skill.name);
              skillUsage.set(skill.name, {
                label: skill.name,
                count: (prev?.count ?? 0) + 1,
                lastUsedAt:
                  Math.max(prev?.lastUsedAt ?? 0, skill.updatedAt?.getTime() ?? 0) || null,
              });
            }
          });
        } catch {
          // Non-fatal: skill metadata lookup is optional.
        }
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

    // 4. Direct canvas card conversations & prompts (Image cards via media tasks; Webpage & Slides cards via artifact jobs)
    const [cardMediaTasks, cardArtifactPrompts] = await Promise.all([
      deps.getRecentMediaTasksForBot
        ? deps.getRecentMediaTasksForBot(actor.spaceId, botId).catch(() => [])
        : Promise.resolve([]),
      deps.getRecentCanvasArtifactPromptsForBot
        ? deps.getRecentCanvasArtifactPromptsForBot(actor.spaceId, botId).catch(() => [])
        : Promise.resolve([]),
    ]);
    for (const task of cardMediaTasks) {
      if (task.surface && task.surface !== "image") continue;
      bumpImageRatio(task.aspect);
      const cleaned = sanitizeUserMessageForHabits(task.prompt ?? "");
      if (cleaned.length >= 6) {
        recentMessages.push({
          id: `card-media:${task.id}`,
          content: `[图片卡片] ${cleaned}`.slice(0, 800),
          createdAt: task.createdAt,
        });
      }
    }
    for (const item of cardArtifactPrompts) {
      const cleaned = sanitizeUserMessageForHabits(item.prompt);
      if (cleaned.length >= 6) {
        const tag = item.format === "presentation" ? "[幻灯片卡片]" : "[网页卡片]";
        recentMessages.push({
          id: `card-artifact:${item.id}`,
          content: `${tag} ${cleaned}`.slice(0, 800),
          createdAt: item.createdAt,
        });
      }
    }
    recentMessages.sort((a, b) => b.createdAt - a.createdAt);
    const topMergedRatio = [...mergedRatioCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    inferredImageRatio = topMergedRatio && topMergedRatio[1] >= 2 ? topMergedRatio[0] : null;

    return {
      assets,
      skillSignals,
      assetUseCounts,
      recentMessages: recentMessages.slice(0, 80),
      inferredExportFormat,
      inferredImageRatio,
      canvasDesignSystems,
    };
  }

  async function executeSynthesis(
    actor: Pick<Actor, "userId" | "spaceId"> & Partial<Actor>,
    botId: string,
    body: LoomHabitSynthesizeInput,
    locale?: string | null,
  ) {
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

      const strictScored = selectBotScopedVisualAssets(ctx.assets, botId, ctx.assetUseCounts, {
        includeUnmarkedSpaceGlobals: false,
      });
      const candidateScored =
        strictScored.length > 0
          ? strictScored
          : selectBotScopedVisualAssets(ctx.assets, botId, ctx.assetUseCounts, {
              includeUnmarkedSpaceGlobals: true,
            });
      const candidateAssets = candidateScored.slice(0, 8).map((item) => item.asset);

      const runVisualTask = async () => {
        if (!includeVisual || candidateAssets.length === 0) return;
        const assetStore = deps.getPersonalAssetStore(actor.spaceId);

        // Reuse L1 structured metadata (pure text, 0 duplicate vision tokens) whenever available.
        const hasStructuredMeta = (a: (typeof candidateAssets)[number]) =>
          Boolean(
            a.description?.trim() ||
              a.style?.trim() ||
              a.taxonomy ||
              (a.aiTags && a.aiTags.length > 0),
          );
        const unanalyzedImages = candidateAssets.filter(
          (a) => a.kind === "image" && a.versions.length > 0 && !hasStructuredMeta(a),
        );

        let tmpDir: string | null = null;
        try {
          let imagePaths: string[] | undefined;
          // Only attach a single compact 2x2 contact sheet when candidate images lack L1 metadata.
          if (unanalyzedImages.length > 0) {
            const tiles: Array<{ slot: number; label: string; bytes: Buffer }> = [];
            for (const img of unanalyzedImages.slice(0, 4)) {
              try {
                const blob = assetStore.content(img.id);
                if (blob.bytes.byteLength > 0 && blob.bytes.byteLength <= 10 * 1024 * 1024) {
                  tiles.push({ slot: tiles.length + 1, label: "图片", bytes: blob.bytes });
                }
              } catch {
                // Skip unreadable blob
              }
            }
            if (tiles.length > 0) {
              const sheet = await composeVisualContactSheet(tiles);
              if (sheet) {
                tmpDir = await mkdtemp(join(tmpdir(), "loom-habits-vis-"));
                const filePath = join(tmpDir, "habits-grid.jpg");
                await writeFile(filePath, sheet.bytes);
                imagePaths = [filePath];
              }
            }
          }

          const prompt = buildVisualHabitsAiPrompt({
            images: candidateAssets,
            existingScenes: known.existingScenes,
            assetUseCounts: ctx.assetUseCounts,
            canvasDesignSystems: ctx.canvasDesignSystems,
          });
          const raw = await deps.runPrompt!(
            { userId: actor.userId, spaceId: actor.spaceId },
            prompt,
            imagePaths,
            { agentId: botId, maxTokens: 1400 },
          );
          const parsed = parseVisualHabitsAiJson(raw);
          if (parsed.length > 0) {
            proposals.visualBoards = parsed;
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
        const hasSignalData =
          (ctx.recentMessages?.length ?? 0) > 0 ||
          candidateScored.length > 0 ||
          Boolean(ctx.inferredImageRatio) ||
          (ctx.canvasDesignSystems?.length ?? 0) > 0;
        if (!includeRules || !hasSignalData) return;
        try {
          const prompt = buildRulesHabitsAiPrompt({
            messages: ctx.recentMessages ?? [],
            existingRules: known.existingRules,
            usageSignals: {
              imageRatio: ctx.inferredImageRatio ?? null,
              exportFormat: ctx.inferredExportFormat ?? null,
              designSystems: ctx.canvasDesignSystems,
              visualAssetsSummary: candidateScored.slice(0, 8).map((item) => ({
                id: item.asset.id,
                kind: item.asset.kind,
                style: item.asset.style,
                usage: item.asset.usage,
                description: item.asset.description,
                useCount: item.useCount,
              })),
            },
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

    return store.synthesize(actor.spaceId, botId, body, ctx, aiProposals, locale);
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

  app.patch(
    "/api/loom/bots/:botId/habits/settings",
    handle(async (c, actor, botId) => {
      const locale = resolveRequestLocale(c.req.raw.headers);
      const body = (await c.req.json().catch(() => ({}))) as Partial<LoomHabitSettingsInput>;
      if (typeof body.autoSummarize !== "boolean") {
        return c.json({ ok: false, error: "autoSummarize boolean is required" }, 400);
      }
      const ctx = await buildContext(actor, botId);
      const overview = store.updateSettings(
        actor.spaceId,
        botId,
        { autoSummarize: body.autoSummarize },
        ctx,
        locale,
      );
      return c.json({ ok: true, overview });
    }),
  );

  app.post(
    "/api/loom/bots/:botId/habits/synthesize",
    handle(async (c, actor, botId) => {
      const body = (await c.req.json().catch(() => ({}))) as LoomHabitSynthesizeInput;
      const locale = resolveRequestLocale(c.req.raw.headers);
      const result = await executeSynthesis(actor, botId, body, locale);
      return c.json({ ok: true, ...result });
    }),
  );

  return {
    maybeAutoSynthesize: async (scope, rawBotId) => {
      const botId = sanitizeBotId(rawBotId);
      if (!botId) return;
      if (!store.getAutoSummarize(scope.spaceId, botId)) return;
      const key = `${scope.spaceId}::${botId}`;
      if (autoSynthInFlight.has(key)) return;
      autoSynthInFlight.add(key);
      try {
        const ctx = await buildContext(scope, botId);
        const overview = store.overview(scope.spaceId, botId, ctx);
        if (!overview.summary.refreshSuggested) return;
        await executeSynthesis(scope, botId, { includeVisual: true, includeRules: true });
      } catch {
        // Non-fatal background refresh
      } finally {
        autoSynthInFlight.delete(key);
      }
    },
  };
}
