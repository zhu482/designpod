import { LIVE_ORGANIZATION } from "../billing/billing.js";
import type { PrismaClient } from "../database/client.js";
import { runAsSystem } from "../database/row-security.js";
import { normalizeEmail, OPEN_ORGANIZATION_INVITATION_EMAIL } from "./organization-members.js";
import { hashInviteToken } from "./space-members.js";

const ORG_INVITE_RE = /^\/join\/([A-Za-z0-9_-]{1,200})$/;
const SPACE_INVITE_RE = /^\/invite\/([A-Za-z0-9_-]{1,200})$/;

export type ParsedSignupInvite =
  | { kind: "organization"; invitationId: string }
  | { kind: "space"; token: string };

/** Parses an in-app invite path (`/join/:id` or `/invite/:token`) into its typed invite target. */
export function parseSignupInvitePath(raw: string | null | undefined): ParsedSignupInvite | null {
  const trimmed = raw?.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  const orgMatch = ORG_INVITE_RE.exec(trimmed);
  if (orgMatch?.[1]) return { kind: "organization", invitationId: orgMatch[1] };
  const spaceMatch = SPACE_INVITE_RE.exec(trimmed);
  if (spaceMatch?.[1]) return { kind: "space", token: spaceMatch[1] };
  return null;
}

/** Returns true when a live organization invitation or unconsumed space invite admits signup. */
export async function hasLiveSignupInvite(
  prisma: PrismaClient,
  input: { invitePath: string | null | undefined; email?: string | undefined },
): Promise<boolean> {
  const parsed = parseSignupInvitePath(input.invitePath);
  if (!parsed) return false;
  const now = new Date();
  return runAsSystem("verify signup invite admission", async () => {
    if (parsed.kind === "organization") {
      const invitation = await prisma.invitation.findFirst({
        where: {
          id: parsed.invitationId,
          status: "pending",
          expiresAt: { gt: now },
          organization: LIVE_ORGANIZATION,
        },
        select: { email: true },
      });
      if (!invitation) return false;
      if (invitation.email === OPEN_ORGANIZATION_INVITATION_EMAIL) return true;
      if (!input.email?.trim()) return true;
      return normalizeEmail(input.email) === invitation.email;
    }
    const spaceInvite = await prisma.spaceInvite.findFirst({
      where: {
        tokenHash: hashInviteToken(parsed.token),
        acceptedAt: null,
        expiresAt: { gt: now },
        space: { deletingAt: null },
      },
      select: { id: true },
    });
    return Boolean(spaceInvite);
  });
}
