import { Trans, useLingui } from "@lingui/react/macro";
import type {
  OrganizationInvitation,
  OrganizationMember,
  OrganizationMembers,
} from "@opendesignbot/contracts";
import { accountDisplay } from "@opendesignbot/core";
import {
  Badge,
  Button,
  CopyTextFallback,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@opendesignbot/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  Copy,
  Link2,
  LogIn,
  Ellipsis as MoreHorizontal,
  X,
} from "lucide-react";
import { useState } from "react";
import { useQueryUserId, useSave } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import type { Organization } from "../../lib/spaces/organizations";
import { organizationMembersQuery, organizationsQuery } from "../../lib/spaces/organizations";
import { useCopyInviteLink } from "../../lib/spaces/use-copy-invite-link";
import { ConfirmDialog } from "../ConfirmDialog";
import { SettingsPageHeader } from "../settings/SettingsPageHeader";
import { SettingsGroup } from "../settings/SettingsRows";
import { JoinTeamDialog } from "./JoinTeamDialog";
import { LocalInviteShareBar } from "./LocalInviteShareBar";
import { PersonRow } from "./PersonRow";

type Change =
  | { kind: "role"; member: OrganizationMember; role: "admin" | "member" }
  | { kind: "remove"; member: OrganizationMember }
  | { kind: "cancel"; invitation: OrganizationInvitation };

/** Everyone in the organization; its owner and admins also invite, change roles and remove. */
export function OrganizationMembersSettings({
  organization,
  onBack,
}: {
  organization: Organization;
  onBack?: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const userId = useQueryUserId();
  const organizationId = organization.id;
  const query = useQuery(organizationMembersQuery(userId, organizationId));
  // The organization list holds the member count, and its key prefixes this list's.
  const stale = [organizationsQuery(userId).queryKey];
  const [removing, setRemoving] = useState<OrganizationMember | null>(null);
  const [joiningTeam, setJoiningTeam] = useState(false);
  const { manualLink, copyLink, dismissManualLink } = useCopyInviteLink();

  const createOpenLink = useSave({
    save: (_: void, rpc) => rpc.organizations.invitations.create({ organizationId }),
    stale,
    onSaved: async (sent) => {
      await copyLink(sent.url);
    },
  });
  const change = useSave({
    save: async (ask: Change, rpc) => {
      if (ask.kind === "cancel") {
        await rpc.organizations.invitations.cancel({
          organizationId,
          invitationId: ask.invitation.id,
        });
      } else if (ask.kind === "remove") {
        await rpc.organizations.members.remove({ organizationId, userId: ask.member.userId });
      } else {
        await rpc.organizations.members.setRole({
          organizationId,
          userId: ask.member.userId,
          role: ask.role,
        });
      }
    },
    stale,
    onSaved: () => setRemoving(null),
  });

  const members: OrganizationMembers | undefined = query.data;
  const canManage = members?.canManage === true;
  const memberCount = members?.members.length ?? organization.memberCount;
  const invitations = members?.invitations ?? [];
  const removingName = removing ? accountDisplay(removing, removing.email).label : "";

  return (
    <div className="space-y-6" data-testid="organization-members">
      {onBack ? <SettingsPageHeader title={t`Members`} onBack={onBack} /> : null}

      {/* Primary team collaboration card (Ethereal Mist & Obsidian floating surface) */}
      <section className="space-y-4 rounded-2xl border border-border/60 bg-card p-5 shadow-[0_4px_20px_rgba(20,21,24,0.04)] dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span
              aria-hidden="true"
              className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted/70 text-foreground"
            >
              <Building2 className="size-4.5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="truncate text-body font-semibold text-foreground">
                  {organization.name}
                </h3>
                <Badge variant="secondary" className="tabular-nums">
                  {memberCount}
                </Badge>
              </div>
              <p className="text-caption text-muted-foreground">
                <Trans>Invite teammates to collaborate in real time, or join another team.</Trans>
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="default"
              data-testid="members-join-team-button"
              className="gap-1.5 rounded-full bg-background px-4"
              onClick={() => setJoiningTeam(true)}
            >
              <LogIn className="size-3.5" />
              <Trans>Join team</Trans>
            </Button>
            {canManage ? (
              <Button
                type="button"
                size="default"
                data-testid="members-copy-invite-link"
                className="gap-1.5 rounded-full px-4"
                disabled={createOpenLink.pending}
                onClick={() => createOpenLink.run(undefined)}
              >
                <Link2 className="size-3.5" />
                <Trans>Copy invite link</Trans>
              </Button>
            ) : null}
          </div>
        </div>

        {canManage ? (
          <>
            <LocalInviteShareBar
              variant="inline"
              onModeChanged={() => {
                void queryClient.invalidateQueries({
                  queryKey: organizationMembersQuery(userId, organizationId).queryKey,
                });
              }}
            />

            {createOpenLink.error ? (
              <p role="alert" className="text-body-sm text-destructive">
                {errorText(createOpenLink.error, t`Could not create invite link`)}
              </p>
            ) : null}
          </>
        ) : null}
      </section>

      {/* Active members list */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <h4 className="text-caption font-medium text-muted-foreground">
            <Trans>Team members</Trans>
          </h4>
          <span className="text-caption tabular-nums text-muted-foreground">{memberCount}</span>
        </div>
        <SettingsGroup>
          {members ? (
            <ul className="divide-y divide-border/70" aria-label={t`Members`}>
              {members.members.map((member) => (
                <PersonRow
                  key={member.userId}
                  person={member}
                  badge={<RoleBadge role={member.role} />}
                  trailing={
                    member.manageable ? (
                      <RowMenu label={accountDisplay(member, member.email).label}>
                        {member.roleChangeable ? (
                          <>
                            <DropdownMenuItem
                              disabled={change.pending}
                              onClick={() =>
                                change.run({
                                  kind: "role",
                                  member,
                                  role: member.role === "admin" ? "member" : "admin",
                                })
                              }
                            >
                              {member.role === "admin" ? (
                                <Trans>Make member</Trans>
                              ) : (
                                <Trans>Make admin</Trans>
                              )}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                          </>
                        ) : null}
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => {
                            change.reset();
                            setRemoving(member);
                          }}
                        >
                          <Trans>Remove</Trans>
                        </DropdownMenuItem>
                      </RowMenu>
                    ) : null
                  }
                />
              ))}
            </ul>
          ) : (
            <p className="px-4 py-3 text-body-sm text-muted-foreground">
              {query.error ? (
                errorText(query.error, t`Could not load members`)
              ) : (
                <Trans>Loading…</Trans>
              )}
            </p>
          )}
        </SettingsGroup>
      </div>

      {/* Active invitations & open links section */}
      {invitations.length > 0 ? (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h4 className="text-caption font-medium text-muted-foreground">
              <Trans>Active invitations</Trans>
            </h4>
            <span className="text-caption tabular-nums text-muted-foreground">
              {invitations.length}
            </span>
          </div>
          <SettingsGroup>
            <ul className="divide-y divide-border/70" aria-label={t`Active invitations`}>
              {invitations.map((invitation) => {
                const isOpenLink = !invitation.email;
                return (
                  <PersonRow
                    key={invitation.id}
                    person={
                      isOpenLink
                        ? { name: t`Open invite link`, email: invitation.url, image: null }
                        : { name: "", email: invitation.email, image: null }
                    }
                    badge={
                      <Badge variant="outline">
                        {isOpenLink ? <Trans>Link</Trans> : <Trans>Invited</Trans>}
                      </Badge>
                    }
                    trailing={
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t`Copy invite link`}
                          title={t`Copy invite link`}
                          onClick={() => void copyLink(invitation.url)}
                        >
                          <Copy className="size-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground hover:text-destructive"
                          aria-label={t`Cancel invitation`}
                          title={t`Cancel invitation`}
                          disabled={change.pending}
                          onClick={() => change.run({ kind: "cancel", invitation })}
                        >
                          <X className="size-3.5" />
                        </Button>
                      </div>
                    }
                  />
                );
              })}
            </ul>
          </SettingsGroup>
        </div>
      ) : null}

      {change.error && !removing ? (
        <p role="alert" className="text-body-sm text-destructive">
          {errorText(change.error)}
        </p>
      ) : null}

      {removing ? (
        <ConfirmDialog
          onCancel={() => setRemoving(null)}
          title={<Trans>Remove {removingName}?</Trans>}
          description={<Trans>Spaces only they use pass to you.</Trans>}
          error={change.error ? errorText(change.error, t`Could not remove member`) : null}
          busy={change.pending}
          onConfirm={() => change.run({ kind: "remove", member: removing })}
          confirmLabel={<Trans>Remove</Trans>}
        />
      ) : null}

      <JoinTeamDialog open={joiningTeam} onOpenChange={setJoiningTeam} />

      <CopyTextFallback
        open={manualLink !== null}
        onOpenChange={(open) => {
          if (!open) dismissManualLink();
        }}
        text={manualLink ?? ""}
        label={t`Invite link`}
      />
    </div>
  );
}

function RoleBadge({ role }: { role: OrganizationMember["role"] }) {
  if (role === "member") return null;
  return (
    <Badge variant="secondary">
      {role === "owner" ? <Trans>Owner</Trans> : <Trans>Admin</Trans>}
    </Badge>
  );
}

function RowMenu({ label, children }: { label: string; children: React.ReactNode }) {
  const { t } = useLingui();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t`Actions for ${label}`}
        render={<Button variant="ghost" size="icon-sm" className="text-muted-foreground" />}
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-40">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
