import type { Bot } from "@designpod/contracts";
import { BotAvatar, ListSearchInput } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { Clock, Inbox, Package, Star } from "lucide-react";
import type { CollectionFilter } from "./library-helpers";

export interface LibrarySidebarProps {
  readonly searchQuery: string;
  readonly onSearchQueryChange: (next: string) => void;
  readonly collection: CollectionFilter;
  readonly selectedBotId: string | null;
  readonly bots: readonly Bot[];
  readonly stats: {
    readonly total: number;
    readonly recent: number;
    readonly starred: number;
    readonly unorganized: number;
    readonly byBot: ReadonlyMap<string, number>;
  };
  readonly onSelectCollection: (next: CollectionFilter) => void;
  readonly onSelectBot: (botId: string | null) => void;
}

export function LibrarySidebar({
  searchQuery,
  onSearchQueryChange,
  collection,
  selectedBotId,
  bots,
  stats,
  onSelectCollection,
  onSelectBot,
}: LibrarySidebarProps) {
  const { t } = useLingui();

  const collections = [
    { id: "all" as const, label: t`All Assets`, icon: Package, count: stats.total },
    { id: "recent" as const, label: t`Recent`, icon: Clock, count: stats.recent },
    {
      id: "starred" as const,
      label: t`Starred`,
      icon: Star,
      count: stats.starred > 0 ? stats.starred : undefined,
    },
    { id: "unorganized" as const, label: t`Unorganized`, icon: Inbox, count: stats.unorganized },
  ];

  return (
    <aside className="relative flex w-56 shrink-0 flex-col justify-between border-e border-border/50 bg-card/65 p-3 backdrop-blur-md">
      <div className="loom-no-scrollbar flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto">
        <search>
          <ListSearchInput
            query={searchQuery}
            setQuery={onSearchQueryChange}
            label={t`Search assets or tags`}
            placeholder={t`Search name, tags...`}
            shape="pill"
            size="sm"
            surface="card"
          />
        </search>

        <div className="flex flex-col gap-1">
          {collections.map((entry) => {
            const Icon = entry.icon;
            const active = collection === entry.id && !selectedBotId;
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => onSelectCollection(entry.id)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-1.5 transition-colors ${
                  active
                    ? "border border-border/60 bg-card font-medium text-foreground shadow-xs"
                    : "border border-transparent text-muted-foreground hover:bg-card/60 hover:text-foreground"
                }`}
              >
                <span className="inline-flex items-center gap-2 text-label">
                  <Icon className="size-3.5" />
                  <span>{entry.label}</span>
                </span>
                {entry.count !== undefined ? (
                  <span className="font-mono text-label tabular-nums">{entry.count}</span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-1.5 pt-1">
          <div className="flex items-center justify-between px-2">
            <span className="text-label font-medium text-muted-foreground">{t`Assistants`}</span>
          </div>

          <div className="flex flex-col gap-1">
            {bots.map((bot) => {
              const count = stats.byBot.get(bot.id) ?? 0;
              const active = selectedBotId === bot.id;
              return (
                <button
                  key={bot.id}
                  type="button"
                  onClick={() => onSelectBot(active ? null : bot.id)}
                  className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 transition-colors ${
                    active ? "bg-card shadow-xs" : "hover:bg-card/60"
                  }`}
                >
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <BotAvatar
                      avatarSet={bot.avatarSet}
                      color={bot.color}
                      identity={bot.id}
                      size={20}
                      status={bot.status}
                    />
                    <span className="truncate text-body-sm text-foreground">{bot.name}</span>
                  </span>
                  {count > 0 ? (
                    <span className="font-mono text-label tabular-nums text-muted-foreground">
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </aside>
  );
}
