import { parseSkillMd } from "@designpod/core";
import {
  readLoomBotDisabledSkillsSync,
  writeLoomBotDisabledSkillsSync,
} from "@designpod/studio-engine/lifecycle-cleanup";
import type { OfficialSkillCatalogItem } from "@designpod/studio-engine/official-skills-mirror";
import { createOfficialSkillsMirror } from "@designpod/studio-engine/official-skills-mirror";
import { prepareMarketplaceInstall } from "../../tools/marketplace-skill.js";
import { listAgentSkillRecords, skillCreateFromTool } from "../../tools/skill-tools.js";
import type { RunContext } from "../assembly/run-context.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeSkillNameList(args: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (typeof args.skill_name === "string" && args.skill_name.trim()) {
    out.push(args.skill_name.trim());
  }
  if (Array.isArray(args.skill_names)) {
    for (const item of args.skill_names) {
      if (typeof item === "string" && item.trim()) {
        out.push(item.trim());
      }
    }
  }
  return [...new Set(out)];
}

async function resolveTargetBotId(
  ctx: RunContext,
  rawBotId: unknown,
): Promise<{ botId: string } | { error: string }> {
  const requested = cleanString(rawBotId);
  if (!requested || requested === ctx.bot.id) {
    return { botId: ctx.bot.id };
  }
  const botModel = (
    ctx.deps.prisma as unknown as {
      bot?: { findFirst?: (args: unknown) => Promise<{ id: string } | null> };
    }
  ).bot;
  if (botModel?.findFirst) {
    const found = await botModel.findFirst({
      where: { id: requested, spaceId: ctx.run.spaceId },
      select: { id: true },
    });
    if (!found) {
      return { error: `Bot not found in this space: ${requested}` };
    }
  }
  return { botId: requested };
}

async function loomBotSkills(ctx: RunContext, call: ToolCall) {
  if (!ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom data directory for bot skills." });
  }
  const action = cleanString(call.args.action);
  if (!action) {
    return call.finish({ error: "action is required (list, assign, unassign)." });
  }

  const targetBot = await resolveTargetBotId(ctx, call.args.bot_id);
  if ("error" in targetBot) {
    return call.finish({ error: targetBot.error });
  }
  const botId = targetBot.botId;

  const owner = { spaceId: ctx.run.spaceId, userId: ctx.run.userId };
  const installedRecords = await listAgentSkillRecords(ctx.deps.prisma, owner);
  const canonicalByLower = new Map(
    installedRecords.map((skill) => [skill.name.trim().toLowerCase(), skill]),
  );
  const disabledSet = readLoomBotDisabledSkillsSync(ctx.deps.dataDir, ctx.run.spaceId, botId);

  if (action === "list") {
    const filter = cleanString(call.args.filter) || "all";
    const entries = installedRecords
      .map((skill) => {
        const enabled = !disabledSet.has(skill.name);
        return {
          name: skill.name,
          description: skill.description,
          source: skill.source,
          readOnly: skill.readOnly,
          enabled,
        };
      })
      .filter((entry) => {
        if (filter === "enabled") return entry.enabled;
        if (filter === "disabled") return !entry.enabled;
        return true;
      });
    return call.finish({
      ok: true,
      botId,
      totalInstalled: installedRecords.length,
      enabledCount: installedRecords.length - disabledSet.size,
      disabledCount: disabledSet.size,
      disabledSkillNames: [...disabledSet].sort((a, b) => a.localeCompare(b)),
      skills: entries,
    });
  }

  if (action === "assign" || action === "unassign") {
    const requestedNames = normalizeSkillNameList(call.args);
    if (requestedNames.length === 0) {
      return call.finish({
        error: `Provide skill_name or skill_names for action='${action}'.`,
      });
    }

    const canonicalTargets: string[] = [];
    const missing: string[] = [];
    for (const raw of requestedNames) {
      const matched = canonicalByLower.get(raw.toLowerCase());
      if (!matched) {
        missing.push(raw);
      } else {
        canonicalTargets.push(matched.name);
      }
    }

    if (missing.length > 0) {
      return call.finish({
        error: `Skill(s) not installed locally: ${missing.join(", ")}. Marketplace skills stay isolated until explicitly installed via loom_skills(action='install'), or create a custom local skill via skill_create.`,
      });
    }

    const nextDisabled = new Set(disabledSet);
    for (const canonical of canonicalTargets) {
      if (action === "assign") {
        nextDisabled.delete(canonical);
      } else {
        nextDisabled.add(canonical);
      }
    }

    const persisted = writeLoomBotDisabledSkillsSync(ctx.deps.dataDir, ctx.run.spaceId, botId, [
      ...nextDisabled,
    ]);

    return call.finish({
      ok: true,
      action,
      botId,
      updatedSkills: canonicalTargets,
      disabledSkillNames: persisted,
    });
  }

  return call.finish({ error: `Unsupported loom_skills bot action: ${action}` });
}

function matchesMarketplaceItem(
  item: OfficialSkillCatalogItem,
  queryLower: string,
  categoryLower: string,
): boolean {
  if (categoryLower) {
    const matchesCat =
      item.category.toLowerCase() === categoryLower ||
      item.categoryLabel.toLowerCase().includes(categoryLower);
    if (!matchesCat) return false;
  }
  if (!queryLower) return true;
  const tokens = queryLower.split(/\s+/).filter(Boolean);
  const haystack = [
    item.title,
    item.slug,
    item.description,
    item.category,
    item.categoryLabel,
    item.spec,
    item.compatLabel,
    ...item.keywords,
  ]
    .join(" ")
    .toLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

function sanitizeInstalledSkillName(raw: string, fallback: string): string {
  const clean = raw.replace(/\r?\n/g, " ").trim().slice(0, 80);
  if (clean) return clean;
  return fallback.replace(/\r?\n/g, " ").trim().slice(0, 80) || "installed-skill";
}

function sanitizeInstalledDescription(raw: string, fallback: string): string {
  const clean = raw.replace(/\r?\n/g, " ").trim().slice(0, 2000);
  if (clean) return clean;
  return (
    fallback.replace(/\r?\n/g, " ").trim().slice(0, 2000) || "Installed from Loom Skill Marketplace"
  );
}

async function loomSkillMarketplace(ctx: RunContext, call: ToolCall) {
  if (!ctx.deps.dataDir) {
    return call.finish({ error: "Unable to resolve Loom data directory for skill marketplace." });
  }
  const action = cleanString(call.args.action);
  if (!action) {
    return call.finish({ error: "action is required (search, preview, install)." });
  }

  const mirror = createOfficialSkillsMirror({ dataDir: ctx.deps.dataDir });
  const owner = { spaceId: ctx.run.spaceId, userId: ctx.run.userId };
  const installedRecords = await listAgentSkillRecords(ctx.deps.prisma, owner);
  const installedByLower = new Map(
    installedRecords.map((rec) => [rec.name.trim().toLowerCase(), rec]),
  );

  if (action === "search") {
    const query = cleanString(call.args.query).toLowerCase();
    const category = cleanString(call.args.category).toLowerCase();
    const rawLimit =
      typeof call.args.limit === "number" && Number.isFinite(call.args.limit)
        ? Math.trunc(call.args.limit)
        : 10;
    const limit = Math.max(1, Math.min(30, rawLimit));

    const snapshot = await mirror.loadCatalog();
    if (!snapshot || snapshot.items.length === 0) {
      return call.finish({
        ok: true,
        total: 0,
        categories: [],
        items: [],
        note: "Official skill marketplace catalog is currently unavailable offline.",
      });
    }

    const categoriesMap = new Map<string, string>();
    for (const item of snapshot.items) {
      if (!categoriesMap.has(item.category)) {
        categoriesMap.set(item.category, item.categoryLabel);
      }
    }

    const filtered = snapshot.items.filter((item) => matchesMarketplaceItem(item, query, category));
    return call.finish({
      ok: true,
      source: snapshot.source,
      totalCatalog: snapshot.items.length,
      totalMatches: filtered.length,
      categories: [...categoriesMap.entries()].map(([id, label]) => ({ id, label })),
      items: filtered.slice(0, limit).map((item) => {
        const installed =
          installedByLower.has(item.title.trim().toLowerCase()) ||
          installedByLower.has(item.slug.trim().toLowerCase());
        return {
          slug: item.slug,
          title: item.title,
          description: item.description,
          category: item.category,
          categoryLabel: item.categoryLabel,
          compatLabel: item.compatLabel,
          keywords: item.keywords.slice(0, 8),
          installed,
        };
      }),
    });
  }

  const slug = cleanString(call.args.slug);
  if (!slug) {
    return call.finish({ error: `slug is required for action='${action}'.` });
  }

  const snapshot = await mirror.loadCatalog();
  const catalogItem = snapshot?.items.find(
    (entry) =>
      entry.slug.toLowerCase() === slug.toLowerCase() ||
      entry.id.toLowerCase() === slug.toLowerCase(),
  );
  const resolvedSlug = catalogItem?.slug ?? slug;
  const loadedMd = await mirror.loadMarkdown(resolvedSlug);
  const markdownContent = loadedMd?.content?.trim() || catalogItem?.content?.trim() || "";

  if (!catalogItem && !markdownContent) {
    return call.finish({ error: `Marketplace skill not found: ${slug}` });
  }

  if (action === "preview") {
    const installed = Boolean(
      (catalogItem &&
        (installedByLower.has(catalogItem.title.trim().toLowerCase()) ||
          installedByLower.has(catalogItem.slug.trim().toLowerCase()))) ||
        installedByLower.has(resolvedSlug.toLowerCase()),
    );
    return call.finish({
      ok: true,
      skill: {
        slug: resolvedSlug,
        title: catalogItem?.title ?? resolvedSlug,
        description: catalogItem?.description ?? "",
        category: catalogItem?.category ?? "",
        categoryLabel: catalogItem?.categoryLabel ?? "",
        compatLabel: catalogItem?.compatLabel ?? "",
        keywords: catalogItem?.keywords ?? [],
        samplePrompts: catalogItem?.samplePrompts ?? [],
        installed,
        content: markdownContent,
      },
    });
  }

  if (action === "install") {
    const customName = cleanString(call.args.custom_name);
    const parsed = markdownContent ? parseSkillMd(markdownContent) : { error: "empty" as const };
    const parsedOk = !("error" in parsed) ? parsed : null;

    const targetName = sanitizeInstalledSkillName(customName || resolvedSlug, resolvedSlug);
    const targetDescription = sanitizeInstalledDescription(
      parsedOk?.description || catalogItem?.description || "",
      catalogItem?.title || resolvedSlug,
    );

    if (call.args.confirm !== true) {
      return call.finish({
        ok: false,
        requiresConfirmation: true,
        skill: {
          slug: resolvedSlug,
          installName: targetName,
          title: catalogItem?.title ?? resolvedSlug,
          description: targetDescription,
          categoryLabel: catalogItem?.categoryLabel ?? "",
        },
        message:
          "Ask the user to confirm installing this marketplace skill into their local space library, then re-call loom_skills(action='install', slug, confirm=true).",
      });
    }

    const assignToBot = call.args.assign_to_bot !== false;
    const targetBot = await resolveTargetBotId(ctx, call.args.bot_id);
    if ("error" in targetBot) {
      return call.finish({ error: targetBot.error });
    }
    const botId = targetBot.botId;

    const enableOnBotIfNeeded = (canonicalName: string): boolean => {
      if (!assignToBot || !ctx.deps.dataDir) return false;
      const disabled = readLoomBotDisabledSkillsSync(ctx.deps.dataDir, ctx.run.spaceId, botId);
      if (disabled.has(canonicalName)) {
        const next = [...disabled].filter((name) => name !== canonicalName);
        writeLoomBotDisabledSkillsSync(ctx.deps.dataDir, ctx.run.spaceId, botId, next);
      }
      return true;
    };

    const reuse = (existing: { name: string; id: string }) => {
      const assigned = enableOnBotIfNeeded(existing.name);
      return call.finish({
        ok: true,
        alreadyInstalled: true,
        id: existing.id,
        name: existing.name,
        slug: resolvedSlug,
        ...(assigned ? { assignedToBot: botId } : {}),
      });
    };

    const existing = installedByLower.get(targetName.toLowerCase());
    if (existing) return reuse(existing);

    const install = await prepareMarketplaceInstall(
      ctx.deps.prisma,
      owner,
      resolvedSlug,
      ctx.deps.dataDir,
      {
        markdown: loadedMd?.content ?? "",
        customName: customName ? targetName : undefined,
      },
    );
    if (install.legacy) return reuse(install.legacy);

    const created = await skillCreateFromTool(
      ctx.deps.prisma,
      owner,
      {
        content: install.document,
      },
      install.files,
    );

    if ("error" in created && created.error) {
      return call.finish(created);
    }

    const installedName =
      typeof created.name === "string" && created.name.trim() ? created.name.trim() : targetName;
    const assigned = enableOnBotIfNeeded(installedName);

    return call.finish({
      ok: true,
      installed: true,
      id: created.id,
      name: installedName,
      slug: resolvedSlug,
      description: targetDescription,
      ...(assigned ? { assignedToBot: botId } : {}),
    });
  }

  return call.finish({ error: `Unsupported loom_skills marketplace action: ${action}` });
}

async function loomSkills(ctx: RunContext, call: ToolCall) {
  const action = typeof call.args.action === "string" ? call.args.action.trim() : "";
  if (action === "list" || action === "assign" || action === "unassign") {
    return loomBotSkills(ctx, call);
  }
  if (action === "search" || action === "preview" || action === "install") {
    return loomSkillMarketplace(ctx, call);
  }
  return call.finish({
    error: `Unsupported loom_skills action: "${action || "(empty)"}". Use list, assign, unassign, search, preview, or install.`,
  });
}

export const loomSkillsToolHandlers: ToolHandlers = {
  loom_skills: loomSkills,
};
