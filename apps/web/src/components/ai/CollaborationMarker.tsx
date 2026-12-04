import type { BotAvatarSet } from "@opendesignbot/contracts";
import { splitPeerLabel } from "@opendesignbot/core";
import type { GroupAvatarMember } from "@opendesignbot/ui-web";
import { BotAvatar, GroupAvatar } from "@opendesignbot/ui-web";

export function CollaborationMarker({
  color,
  avatarSet,
  identity,
  label,
  peerName,
  onClick,
}: {
  color: string;
  avatarSet?: BotAvatarSet;
  identity: string;
  label: string;
  peerName: string;
  onClick: () => void;
}) {
  const parts = splitPeerLabel(label, peerName);
  return (
    <div className="flex min-w-0 max-w-full justify-center">
      <button
        type="button"
        data-testid="peer-receipt-chip"
        aria-label={label}
        onClick={onClick}
        className="inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-body-sm text-muted-foreground transition-colors hover:text-foreground/75 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
      >
        {parts.before ? <span className="whitespace-pre-wrap">{parts.before}</span> : null}
        <BotAvatar avatarSet={avatarSet} color={color} identity={identity} size={16} />
        {parts.name ? (
          <span dir="auto" className="truncate font-medium">
            {parts.name}
          </span>
        ) : null}
        {parts.after ? <span className="whitespace-pre-wrap">{parts.after}</span> : null}
      </button>
    </div>
  );
}

/** The working bot with what it is doing right now, such as its current tool call or live thinking summary. */
export function ActiveBotGlyph({
  bots,
  label,
  elapsedSeconds,
}: {
  bots: GroupAvatarMember[];
  label: string;
  elapsedSeconds?: number;
}) {
  const showElapsed = typeof elapsedSeconds === "number" && elapsedSeconds >= 2;
  return (
    <div role="status" className="flex min-h-10 min-w-0 items-center gap-2.5 px-1">
      <GroupAvatar members={bots} size={28} />
      <span
        key={label}
        dir="auto"
        className="block min-w-0 truncate text-body-lg text-muted-foreground animate-in fade-in-0 slide-in-from-bottom-1 duration-150 motion-reduce:animate-none"
      >
        <span className="text-shimmer">{label}</span>
      </span>
      {showElapsed ? (
        <span
          aria-hidden="true"
          className="shrink-0 font-mono text-label tabular-nums text-faint-foreground"
        >
          {`${elapsedSeconds}s`}
        </span>
      ) : null}
    </div>
  );
}
