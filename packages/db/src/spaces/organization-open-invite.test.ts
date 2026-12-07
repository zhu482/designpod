import { describe, expect, it } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import {
  acceptOrganizationInvitation,
  cancelOrganizationInvitation,
  createOrganizationInvitation,
  OPEN_ORGANIZATION_INVITATION_EMAIL,
  OrganizationInvitationNotFoundError,
  previewOrganizationInvitation,
} from "./organization-members.js";

/** Lightweight in-memory Prisma double covering open-link organization invite lifecycle. */
function createFakePrisma() {
  const users = new Map<string, { id: string; name: string; email: string; emailVerified: boolean }>([
    ["owner-1", { id: "owner-1", name: "Owner", email: "owner@test.com", emailVerified: true }],
    ["alice", { id: "alice", name: "Alice", email: "alice@any.com", emailVerified: false }],
    ["bob", { id: "bob", name: "Bob", email: "bob@other.org", emailVerified: false }],
    ["carol", { id: "carol", name: "Carol", email: "carol@third.io", emailVerified: false }],
  ]);
  const members: Array<{ id: string; organizationId: string; userId: string; role: string }> = [
    { id: "m-owner", organizationId: "org-1", userId: "owner-1", role: "owner" },
  ];
  const spaceMembers: Array<{ id: string; organizationId: string; spaceId: string; userId: string; role: string }> = [
    { id: "sm-owner", organizationId: "org-1", spaceId: "space-default", userId: "owner-1", role: "owner" },
  ];
  const invitations: Array<{
    id: string;
    organizationId: string;
    email: string;
    role: string | null;
    status: string;
    expiresAt: Date;
    createdAt: Date;
    inviterId: string;
  }> = [];

  const tx = {
    $executeRaw: async () => 0,
    $queryRaw: async (query: unknown) => {
      const q = query as { sql?: string; strings?: readonly string[] } | readonly string[];
      const sql = Array.isArray(q)
        ? q.join(" ")
        : ((q as { sql?: string }).sql ?? (q as { strings?: readonly string[] }).strings?.join(" ") ?? "");
      if (sql.includes('FROM "spaces"')) return [{ id: "space-default" }];
      return [];
    },
    organization: {
      findUniqueOrThrow: async () => ({ name: "Loom Team" }),
    },
    user: {
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => users.get(where.id)!,
      findUnique: async ({ where }: { where: { id: string } }) => users.get(where.id) ?? null,
    },
    member: {
      findUnique: async ({
        where,
      }: {
        where: { organizationId_userId: { organizationId: string; userId: string } };
      }) =>
        members.find(
          (m) =>
            m.organizationId === where.organizationId_userId.organizationId &&
            m.userId === where.organizationId_userId.userId,
        ) ?? null,
      findFirst: async ({
        where,
      }: {
        where: { organizationId?: string; userId?: string; role?: { not?: string } };
      }) =>
        members.find(
          (m) =>
            (where.organizationId === undefined || m.organizationId === where.organizationId) &&
            (where.userId === undefined || m.userId === where.userId) &&
            (!where.role?.not || m.role !== where.role.not),
        ) ?? null,
      create: async ({ data }: { data: (typeof members)[number] }) => {
        members.push(data);
        return data;
      },
      update: async () => undefined,
    },
    spaceMember: {
      findFirst: async ({ where }: { where: { spaceId: string; userId: string } }) =>
        spaceMembers.find((sm) => sm.spaceId === where.spaceId && sm.userId === where.userId) ??
        null,
      create: async ({ data }: { data: (typeof spaceMembers)[number] }) => {
        spaceMembers.push(data);
        return data;
      },
    },
    invitation: {
      findFirst: async ({
        where,
      }: {
        where: {
          id?: string;
          organizationId?: string;
          email?: string;
          status?: string;
          expiresAt?: { gt: Date };
        };
      }) => {
        const found = invitations.find(
          (inv) =>
            (where.id === undefined || inv.id === where.id) &&
            (where.organizationId === undefined || inv.organizationId === where.organizationId) &&
            (where.email === undefined || inv.email === where.email) &&
            (where.status === undefined || inv.status === where.status) &&
            (!where.expiresAt?.gt || inv.expiresAt > where.expiresAt.gt),
        );
        if (!found) return null;
        return {
          ...found,
          organization: { name: "Loom Team" },
          user: { name: users.get(found.inviterId)?.name ?? "Owner" },
        };
      },
      count: async ({ where }: { where: { organizationId: string; status: string; expiresAt: { gt: Date } } }) =>
        invitations.filter(
          (inv) =>
            inv.organizationId === where.organizationId &&
            inv.status === where.status &&
            inv.expiresAt > where.expiresAt.gt,
        ).length,
      create: async ({ data }: { data: (typeof invitations)[number] }) => {
        invitations.push(data);
        return data;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id?: string; organizationId?: string; email?: string; status?: string };
        data: { status: string };
      }) => {
        let count = 0;
        for (const inv of invitations) {
          if (
            (where.id === undefined || inv.id === where.id) &&
            (where.organizationId === undefined || inv.organizationId === where.organizationId) &&
            (where.email === undefined || inv.email === where.email) &&
            (where.status === undefined || inv.status === where.status)
          ) {
            inv.status = data.status;
            count += 1;
          }
        }
        return { count };
      },
    },
  };

  const prisma = {
    ...tx,
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
  } as unknown as PrismaClient;

  return { prisma, members, spaceMembers, invitations };
}

describe("open link organization invitations", () => {
  it("creates, reuses, lets multiple users with any email join the shared Space, and revokes on cancel", async () => {
    const { prisma, members, spaceMembers } = createFakePrisma();

    const first = await createOrganizationInvitation(prisma, {
      organizationId: "org-1",
      userId: "owner-1",
      sendsEmail: false,
      recipientKey: (e) => e,
    });
    expect(first.created).toBe(true);
    expect(first.send).toBe(false);
    expect(first.email).toBe(OPEN_ORGANIZATION_INVITATION_EMAIL);

    // Calling again reuses the active link so previously shared links stay valid
    const second = await createOrganizationInvitation(prisma, {
      organizationId: "org-1",
      userId: "owner-1",
      sendsEmail: false,
      recipientKey: (e) => e,
    });
    expect(second.created).toBe(false);
    expect(second.id).toBe(first.id);

    // Alice (any unverified email) can preview & join into the org + shared default Space
    const previewA = await previewOrganizationInvitation(prisma, {
      invitationId: first.id,
      userId: "alice",
      requireVerifiedEmail: true,
    });
    expect(previewA).toEqual({ organizationName: "Loom Team", inviterName: "Owner" });

    const joinA = await acceptOrganizationInvitation(prisma, {
      invitationId: first.id,
      userId: "alice",
      requireVerifiedEmail: true,
    });
    expect(joinA).toEqual({ organizationId: "org-1", spaceId: "space-default" });

    // Bob (different email) can reuse the exact same group link
    const joinB = await acceptOrganizationInvitation(prisma, {
      invitationId: first.id,
      userId: "bob",
      requireVerifiedEmail: true,
    });
    expect(joinB).toEqual({ organizationId: "org-1", spaceId: "space-default" });
    expect(members.map((m) => m.userId)).toEqual(["owner-1", "alice", "bob"]);
    expect(spaceMembers.map((sm) => sm.userId)).toEqual(["owner-1", "alice", "bob"]);

    // Alice opening the group link again lands smoothly in the shared Space without error
    const rejoinA = await acceptOrganizationInvitation(prisma, {
      invitationId: first.id,
      userId: "alice",
      requireVerifiedEmail: true,
    });
    expect(rejoinA).toEqual({ organizationId: "org-1", spaceId: "space-default" });

    // Owner cancels the open link -> Carol is rejected immediately
    const cancelled = await cancelOrganizationInvitation(prisma, {
      organizationId: "org-1",
      userId: "owner-1",
      invitationId: first.id,
    });
    expect(cancelled).toBe(true);

    await expect(
      acceptOrganizationInvitation(prisma, {
        invitationId: first.id,
        userId: "carol",
        requireVerifiedEmail: false,
      }),
    ).rejects.toBeInstanceOf(OrganizationInvitationNotFoundError);
  });
});
