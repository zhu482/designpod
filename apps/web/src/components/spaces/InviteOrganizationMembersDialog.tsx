import { Trans, useLingui } from "@lingui/react/macro";
import {
  Badge,
  Button,
  CopyTextFallback,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@opendesignbot/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Link2, Users, X } from "lucide-react";
import { useQueryUserId, useSave } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import type { Organization } from "../../lib/spaces/organizations";
import { organizationMembersQuery, organizationsQuery } from "../../lib/spaces/organizations";
import { useCopyInviteLink } from "../../lib/spaces/use-copy-invite-link";
import { LocalInviteShareBar } from "./LocalInviteShareBar";
import { PersonRow } from "./PersonRow";

/** Modal to invite teammates to the active organization by email and manage pending invites. */
export function InviteOrganizationMembersDialog({
  open,
  onOpenChange,
  organization,
  onManageMembers,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organization: Organization | null;
  onManageMembers?: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const userId = useQueryUserId();
  const organizationId = organization?.id ?? "";
  const { manualLink, copyLink, dismissManualLink } = useCopyInviteLink();
  const stale = [organizationsQuery(userId).queryKey];

  const query = useQuery({
    ...organizationMembersQuery(userId, organizationId),
    enabled: open && Boolean(organizationId),
  });

  const createOpenLink = useSave({
    save: (_: void, rpc) => rpc.organizations.invitations.create({ organizationId }),
    stale,
    onSaved: async (sent) => {
      await copyLink(sent.url);
    },
  });

  const cancelInvite = useSave({
    save: (invitationId: string, rpc) =>
      rpc.organizations.invitations.cancel({ organizationId, invitationId }),
    stale,
  });

  const invitations = query.data?.invitations ?? [];
  const memberCount = query.data?.members.length ?? organization?.memberCount ?? 0;

  return (
    <>
      <Dialog
        open={open && Boolean(organization)}
        onOpenChange={(next) => {
          if (createOpenLink.pending) return;
          onOpenChange(next);
          if (!next) {
            createOpenLink.reset();
            cancelInvite.reset();
          }
        }}
      >
        <DialogContent className="sm:max-w-[460px] rounded-3xl">
          <DialogHeader>
            <DialogTitle>
              <Trans>Invite people</Trans>
            </DialogTitle>
            {organization ? (
              <DialogDescription>
                <Trans>Share an invite link so teammates can join {organization.name}.</Trans>
              </DialogDescription>
            ) : null}
          </DialogHeader>

          <LocalInviteShareBar
            onModeChanged={() => {
              if (organizationId) {
                void queryClient.invalidateQueries({
                  queryKey: organizationMembersQuery(userId, organizationId).queryKey,
                });
              }
            }}
          />

          <Button
            type="button"
            size="lg"
            className="w-full gap-2 rounded-full"
            disabled={createOpenLink.pending || !organizationId}
            onClick={() => createOpenLink.run(undefined)}
          >
            <Link2 className="size-4" />
            <Trans>Copy invite link</Trans>
          </Button>

          {createOpenLink.error ? (
            <p role="alert" className="-mt-2 text-body-sm text-destructive">
              {errorText(createOpenLink.error, t`Could not create invite link`)}
            </p>
          ) : null}

          {invitations.length > 0 ? (
            <div className="space-y-2 border-t border-border pt-3">
              <p className="text-label font-medium text-muted-foreground">
                <Trans>Pending invitations ({invitations.length})</Trans>
              </p>
              <ul
                aria-label={t`Pending invitations`}
                className="rk-scroll max-h-[220px] divide-y divide-border overflow-y-auto rounded-xl border border-border/80 bg-card/50"
              >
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
                            disabled={cancelInvite.pending}
                            onClick={() => cancelInvite.run(invitation.id)}
                          >
                            <X className="size-3.5" />
                          </Button>
                        </div>
                      }
                    />
                  );
                })}
              </ul>
              {cancelInvite.error ? (
                <p role="alert" className="text-body-sm text-destructive">
                  {errorText(cancelInvite.error)}
                </p>
              ) : null}
            </div>
          ) : null}

          {onManageMembers ? (
            <DialogFooter className="items-center justify-between pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="-ms-2 gap-1.5 text-muted-foreground hover:text-foreground"
                onClick={() => {
                  onOpenChange(false);
                  onManageMembers();
                }}
              >
                <Users className="size-3.5" />
                <span>
                  <Trans>Manage all members ({memberCount})</Trans>
                </span>
              </Button>
            </DialogFooter>
          ) : null}
        </DialogContent>
      </Dialog>

      <CopyTextFallback
        open={manualLink !== null}
        onOpenChange={(next) => {
          if (!next) dismissManualLink();
        }}
        text={manualLink ?? ""}
        label={t`Invite link`}
      />
    </>
  );
}
