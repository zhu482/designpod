import { AgentSkillFileInput } from "@designpod/contracts";
import { buildSkillMd, ClientError, parseSkillMd } from "@designpod/core";
import type { PrismaClient } from "@designpod/db";
import { AVAILABILITY_SELECT, availableInSpace, Prisma } from "@designpod/db";
import { createOfficialSkillsMirror } from "@designpod/studio-engine/official-skills-mirror";
import { MAX_SKILL_FILES, MAX_SKILL_FILES_BYTES } from "../integrations/plugin-connectors.js";

function sanitizeValidSkillFiles(raw: Record<string, string>): Record<string, string> {
  const valid: Record<string, string> = {};
  for (const [path, content] of Object.entries(raw)) {
    if (AgentSkillFileInput.safeParse({ path, content }).success) {
      valid[path] = content;
    }
  }
  return valid;
}

/**
 * Loads validated companion reference files from the official skills mirror.
 * Never throws when a companion bundle has not been published yet, so skills
 * without uploaded `references/` remain installable and usable.
 */
export async function loadMarketplaceReferenceFiles(
  slug: string,
  content: string,
  dataDir?: string,
): Promise<Record<string, string>> {
  const mirror = createOfficialSkillsMirror({ dataDir });
  const raw = await mirror.loadReferences(slug, content);
  return sanitizeValidSkillFiles(raw);
}

/**
 * Picks companion files that fit within the database storage limit for `AgentSkill.files`.
 * Oversized bundles (for example, skills with >40 references) return `undefined` rather than
 * blocking installation; individual references remain readable on demand from the mirror.
 */
export function selectStorableMarketplaceFiles(
  files: Record<string, string>,
): Record<string, string> | undefined {
  const entries = Object.entries(files);
  if (!entries.length) return undefined;
  if (entries.length > MAX_SKILL_FILES) return undefined;
  const totalBytes = entries.reduce((sum, [, text]) => sum + Buffer.byteLength(text), 0);
  if (totalBytes > MAX_SKILL_FILES_BYTES) return undefined;
  return files;
}

/**
 * Reads one validated companion reference file on demand for either an inline temporary
 * marketplace skill or an installed official skill whose references were not stored in DB.
 */
export async function resolveMarketplaceReferenceFile(
  slug: string,
  content: string,
  file: string,
  dataDir?: string,
): Promise<string | undefined> {
  const direct = await loadMarketplaceReferenceFiles(slug, content, dataDir);
  if (Object.hasOwn(direct, file)) return direct[file];

  // Installed marketplace skills rewrite frontmatter `name` to the catalog slug, which
  // changes the full-document hash. Fall back to the original mirror markdown only when
  // the parsed body matches verbatim, preventing stale or user-edited skills from mismatching.
  const installedParsed = parseSkillMd(content);
  if ("error" in installedParsed) return undefined;
  const mirror = createOfficialSkillsMirror({ dataDir });
  const upstream = await mirror.loadMarkdown(slug);
  if (!upstream?.content.trim()) return undefined;
  const upstreamParsed = parseSkillMd(upstream.content);
  if ("error" in upstreamParsed) return undefined;
  if (installedParsed.body.trim() !== upstreamParsed.body.trim()) return undefined;

  const upstreamFiles = sanitizeValidSkillFiles(
    await mirror.loadReferences(slug, upstream.content),
  );
  return Object.hasOwn(upstreamFiles, file) ? upstreamFiles[file] : undefined;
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
  if (!content?.trim()) {
    throw new ClientError("BAD_REQUEST", "Official skill markdown unavailable.");
  }
  const parsed = parseSkillMd(content);
  if ("error" in parsed) throw new ClientError("BAD_REQUEST", parsed.error);

  const allFiles = await loadMarketplaceReferenceFiles(slug, content, dataDir);
  const files = selectStorableMarketplaceFiles(allFiles);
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
        if (!updated.count) {
          throw new ClientError("CONFLICT", "Skill changed during installation.");
        }
        return { legacy: { ...legacy, files }, document, files };
      }
      return { legacy, document, files };
    }
  }
  return { document, files };
}
