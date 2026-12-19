import { AgentSkillFileInput } from "@designpod/contracts";
import { buildSkillMd, ClientError, parseSkillMd } from "@designpod/core";
import type { PrismaClient } from "@designpod/db";
import { AVAILABILITY_SELECT, availableInSpace, Prisma } from "@designpod/db";
import { createOfficialSkillsMirror } from "@designpod/studio-engine/official-skills-mirror";
import { MAX_SKILL_FILES, MAX_SKILL_FILES_BYTES } from "../integrations/plugin-connectors.js";

/** The same validation applies before either install path or a temporary read. */
export async function marketplaceReferences(slug: string, content: string, dataDir?: string) {
  const mirror = createOfficialSkillsMirror({ dataDir });
  const files = await mirror.loadReferences(slug, content).catch((err: unknown) => {
    throw new ClientError(
      "BAD_REQUEST",
      err instanceof Error ? err.message : "Skill references unavailable.",
    );
  });
  const entries = Object.entries(files);
  if (!entries.length) return undefined;
  if (
    entries.length > MAX_SKILL_FILES ||
    entries.reduce((sum, [, text]) => sum + Buffer.byteLength(text), 0) > MAX_SKILL_FILES_BYTES ||
    entries.some(([path, content]) => !AgentSkillFileInput.safeParse({ path, content }).success)
  ) {
    throw new ClientError("BAD_REQUEST", "Invalid or oversized skill reference files.");
  }
  return files;
}

// Older clients installed under the upstream name. Only reuse an identical personal
// document, never a custom skill that happens to share its name.
export async function prepareMarketplaceInstall(
  prisma: PrismaClient,
  owner: { spaceId: string; userId: string },
  slug: string,
  dataDir?: string,
  options: { markdown?: string; customName?: string } = {},
) {
  const content =
    options.markdown ?? (await createOfficialSkillsMirror({ dataDir }).loadMarkdown(slug))?.content;
  if (!content?.trim())
    throw new ClientError("BAD_REQUEST", "Official skill markdown unavailable.");
  const parsed = parseSkillMd(content);
  if ("error" in parsed) throw new ClientError("BAD_REQUEST", parsed.error);
  const files = await marketplaceReferences(slug, content, dataDir);
  const name = options.customName || slug;
  const document = buildSkillMd({ ...parsed, name });
  if (!options.customName) {
    const where = {
      ...availableInSpace(owner),
      organizationId: null,
      source: "user",
      name: parsed.name,
    };
    const legacy = await prisma.agentSkill.findFirst({
      where,
      include: { availableIn: AVAILABILITY_SELECT },
    });
    if (legacy && legacy.content.trim() === buildSkillMd(parsed).trim()) {
      const stored = legacy.files;
      if (files && stored && Object.keys(files).some((path) => !Object.hasOwn(stored, path))) {
        throw new ClientError(
          "CONFLICT",
          "Existing skill has incomplete references. Check its files before reinstalling.",
        );
      }
      if (files && !legacy.files) {
        const updated = await prisma.agentSkill.updateMany({
          where: {
            ...where,
            id: legacy.id,
            updatedAt: legacy.updatedAt,
            files: { equals: Prisma.AnyNull },
          },
          data: { files },
        });
        if (!updated.count) throw new ClientError("CONFLICT", "Skill changed during installation.");
      }
      return { legacy, document, files };
    }
  }
  return { document, files };
}
