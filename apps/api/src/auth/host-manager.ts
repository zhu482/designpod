import type { Actor } from "@designpod/contracts";
import type { PrismaClient } from "@designpod/db";
import { isOwnerRole, managedOrganizationId, runAsSystem } from "@designpod/db";

/**
 * Returns true when `actor` owns the active Space, manages its organization
 * (owner/admin), or is flagged as a deployment owner. Used to guard host-level
 * controls and cross-member administrative interventions without locking out
 * single-user/owner workflows.
 */
export async function isSpaceOrOrgManager(
  prisma: PrismaClient | undefined,
  actor: Pick<Actor, "userId" | "spaceId" | "isDeploymentOwner">,
): Promise<boolean> {
  if (actor.isDeploymentOwner === true) return true;
  if (!prisma || !actor.spaceId || !actor.userId) return false;
  return runAsSystem("check space or organization manager role", async () => {
    const membership =
      typeof prisma.spaceMember?.findUnique === "function"
        ? await prisma.spaceMember.findUnique({
            where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
            select: { role: true },
          })
        : null;
    if (membership?.role && isOwnerRole(membership.role)) return true;
    const managedOrg = await managedOrganizationId(prisma, {
      spaceId: actor.spaceId,
      userId: actor.userId,
    });
    return managedOrg !== null;
  });
}
