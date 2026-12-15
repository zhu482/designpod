import { usableModelId } from "@designpod/contracts";
import type { PrismaClient } from "@designpod/db";
import { isOwnerRole, LIVE_ORGANIZATION, runAsSystem } from "@designpod/db";
import { readDisabledCredentialIdsFromDisk } from "@designpod/studio-engine/workspace-settings-reader";
import { isLocalCliProvider } from "../cli-models/agent-clis.js";
import { resolveSharedLoomDataDir } from "../routines/routine-extras-store.js";
import type { MemberMainModel } from "./model-roles.js";
import type { ModelCredential } from "./model-selection.js";

const SPACE_MANAGER_ROLES = new Set(["admin", "owner"]);

type FallbackScope = { userId: string; spaceId: string };

async function verifySpaceMembership(
  prisma: PrismaClient,
  scope: FallbackScope,
): Promise<{ organizationId: string } | null> {
  if (!scope.spaceId || !scope.userId) return null;
  if (typeof prisma.spaceMember?.findFirst !== "function") return null;
  return runAsSystem("verify space membership for shared model fallback", async () => {
    const member = await prisma.spaceMember.findFirst({
      where: {
        spaceId: scope.spaceId,
        userId: scope.userId,
        space: { deletingAt: null, organization: LIVE_ORGANIZATION },
      },
      select: { space: { select: { organizationId: true } } },
    });
    return member ? { organizationId: member.space.organizationId } : null;
  });
}

/**
 * Resolves an organization's shared model connection for any active member of a
 * live Space in that organization (including Space-only collaborators), when
 * execution falls back to Space/organization resources.
 */
export async function findSpaceOrganizationModelConnection(
  prisma: PrismaClient,
  scope: FallbackScope,
  connectionId?: string,
) {
  const membership = await verifySpaceMembership(prisma, scope);
  if (!membership) return null;
  if (typeof prisma.organizationModelConnection?.findFirst !== "function") return null;
  return runAsSystem("resolve space organization model connection", () =>
    prisma.organizationModelConnection.findFirst({
      where: {
        organizationId: membership.organizationId,
        ...(connectionId ? { id: connectionId } : {}),
      },
      select: {
        id: true,
        provider: true,
        modelId: true,
        label: true,
        ciphertext: true,
        secretId: true,
        supportsImages: true,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
  );
}

/** Lists Space owner/admin userIds (excluding `scope.userId`) after verifying membership. */
export async function spaceOwnerUserIds(
  prisma: PrismaClient,
  scope: FallbackScope,
): Promise<string[]> {
  const membership = await verifySpaceMembership(prisma, scope);
  if (!membership) return [];
  if (typeof prisma.spaceMember?.findMany !== "function") return [];
  return runAsSystem("list space owners for shared model fallback", async () => {
    const members = await prisma.spaceMember.findMany({
      where: { spaceId: scope.spaceId, userId: { not: scope.userId } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { userId: true, role: true },
    });
    return members
      .filter((member) => isOwnerRole(member.role) || SPACE_MANAGER_ROLES.has(member.role))
      .map((member) => member.userId);
  });
}

/**
 * Falls back to the Space's organization model connection, or the Space owner's
 * main model / default connected credential, so invited team members can run
 * shared bots immediately without duplicating API keys.
 */
export async function resolveSpaceFallbackMainModel(
  prisma: PrismaClient,
  scope: FallbackScope,
  resolveOwnMain: (ownerScope: FallbackScope) => Promise<MemberMainModel | null>,
): Promise<MemberMainModel | null> {
  const orgConn = await findSpaceOrganizationModelConnection(prisma, scope);
  if (orgConn) {
    return {
      provider: orgConn.provider,
      modelId: orgConn.modelId,
      credential: null,
      organizationConnectionId: orgConn.id,
    };
  }
  const ownerIds = await spaceOwnerUserIds(prisma, scope);
  if (ownerIds.length === 0) return null;
  for (const ownerId of ownerIds) {
    const ownerMain = await runAsSystem("resolve space owner main model", () =>
      resolveOwnMain({ userId: ownerId, spaceId: scope.spaceId }),
    );
    if (
      ownerMain &&
      (ownerMain.credential ||
        ownerMain.organizationConnectionId ||
        isLocalCliProvider(ownerMain.provider))
    ) {
      return ownerMain;
    }
    if (typeof prisma.userModelPreference?.findMany === "function") {
      const disabledIds = readDisabledCredentialIdsFromDisk(resolveSharedLoomDataDir());
      const prefs = await runAsSystem("resolve space owner preferred model credential", () =>
        prisma.userModelPreference.findMany({
          where: { credential: { userId: ownerId } },
          include: { credential: true },
          orderBy: [{ updatedAt: "desc" }],
        }),
      );
      const pref = prefs.find(
        (row) => !disabledIds.has(row.credentialId) && usableModelId(row.modelId),
      );
      const modelId = pref ? usableModelId(pref.modelId) : null;
      if (pref && modelId) {
        return {
          provider: pref.credential.provider,
          modelId,
          credential: {
            ...pref.credential,
            defaultModel: pref.modelId,
            thinkingLevel: pref.thinkingLevel,
          },
        };
      }
    }
  }
  return null;
}

/** Falls back to a Space owner's connected credential for a pinned provider/model. */
export async function findSpaceFallbackCredential(
  prisma: PrismaClient,
  scope: FallbackScope,
  lookupOwnerCredential: (ownerId: string) => Promise<ModelCredential>,
): Promise<ModelCredential> {
  const ownerIds = await spaceOwnerUserIds(prisma, scope);
  for (const ownerId of ownerIds) {
    const credential = await runAsSystem("resolve space owner connected model credential", () =>
      lookupOwnerCredential(ownerId),
    );
    if (credential) return credential;
  }
  return null;
}
