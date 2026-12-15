import type { MessageAuthor } from "@designpod/contracts";
import { accountDisplay } from "@designpod/core";
import { Trans, useLingui } from "@lingui/react/macro";
import { UserAvatar } from "../chat/user-author-badge";

const MAX_AVATARS = 3;

function authorLabel(author: MessageAuthor): string {
  return accountDisplay({ name: author.name, image: author.image ?? null }, author.name).label;
}

function summarizePeople(people: readonly MessageAuthor[]): string {
  if (people.length === 1) return authorLabel(people[0]!);
  if (people.length === 2) return `${authorLabel(people[0]!)} · ${authorLabel(people[1]!)}`;
  const remaining = people.length - 2;
  return `${authorLabel(people[0]!)}, ${authorLabel(people[1]!)} +${remaining}`;
}

/** Whisper-quiet creator & participant line rendered inside a sidebar bot row. */
export function BotPeopleRow({
  createdBy,
  participants,
  sharedSpace = false,
  spaceMemberCount,
  selected = false,
}: {
  createdBy?: MessageAuthor;
  participants?: readonly MessageAuthor[];
  sharedSpace?: boolean;
  spaceMemberCount?: number;
  selected?: boolean;
}) {
  const { t } = useLingui();
  const speakers = participants ?? [];
  if (!createdBy && speakers.length === 0) return null;

  const people: MessageAuthor[] = [];
  const seen = new Set<string>();
  for (const person of speakers) {
    if (seen.has(person.id)) continue;
    seen.add(person.id);
    people.push(person);
  }
  if (createdBy && !seen.has(createdBy.id)) {
    seen.add(createdBy.id);
    people.push(createdBy);
  }

  const visibleAvatars = people.slice(0, MAX_AVATARS);
  const extraCount = Math.max(0, people.length - MAX_AVATARS);
  const ringClass = selected ? "ring-[1.5px] ring-card" : "ring-[1.5px] ring-sidebar";
  const creatorName = createdBy ? authorLabel(createdBy) : "";
  const speakerNames = speakers.map(authorLabel).join(", ");
  const hasSpeakers = speakers.length > 0;
  const labelText = hasSpeakers ? summarizePeople(people) : null;
  const tooltipSummary = [
    createdBy ? t`Created by ${creatorName}` : null,
    hasSpeakers ? t`Active: ${speakerNames}` : null,
    sharedSpace && (spaceMemberCount ?? 0) > 1
      ? t`Shared with ${spaceMemberCount ?? 0} members`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <span
      data-testid="roster-bot-people"
      title={tooltipSummary || undefined}
      className="mt-1.5 flex min-w-0 items-center gap-1.5 text-[11px] leading-tight text-muted-foreground"
    >
      <span className="flex shrink-0 items-center -space-x-1">
        {visibleAvatars.map((person) => (
          <UserAvatar key={person.id} author={person} size="xs" className={ringClass} />
        ))}
        {extraCount > 0 ? (
          <span
            className={`grid size-4 place-items-center rounded-full border border-border bg-muted text-[9px] font-medium tabular-nums text-foreground ${ringClass}`}
          >
            +{extraCount}
          </span>
        ) : null}
      </span>
      <span className="min-w-0 truncate">
        {hasSpeakers ? labelText : <Trans>Created by {creatorName}</Trans>}
      </span>
    </span>
  );
}
