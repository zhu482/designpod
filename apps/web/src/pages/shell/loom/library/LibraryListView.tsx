import type { Bot } from "@designpod/contracts";
import { BotAvatar, Checkbox } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import {
  AudioLines,
  Film,
  Globe,
  Monitor,
  Ellipsis as MoreHorizontal,
  Scissors,
  Star,
  Workflow,
} from "lucide-react";
import type { LibraryItem } from "../LoomLibraryDetailModal";
import { formatLibraryBytes } from "../LoomLibraryDetailModal";
import { formatTimeHHmm, getFileExtBadge } from "./library-helpers";

export interface LibraryListGroup {
  readonly label: string;
  readonly items: readonly LibraryItem[];
}

export interface LibraryListViewProps {
  readonly groups: readonly LibraryListGroup[];
  readonly botsById: ReadonlyMap<string, Bot>;
  readonly batchMode: boolean;
  readonly selectedKeys: ReadonlySet<string>;
  readonly isStarred: (item: LibraryItem) => boolean;
  readonly onActivate: (item: LibraryItem) => void;
  readonly onToggleSelect: (key: string) => void;
  readonly onOpenDetail: (item: LibraryItem) => void;
  readonly onUseInChat: (item: LibraryItem) => void;
  readonly onToggleStar: (item: LibraryItem) => void;
}

export function LibraryListView({
  groups,
  botsById,
  batchMode,
  selectedKeys,
  isStarred,
  onActivate,
  onToggleSelect,
  onOpenDetail,
  onUseInChat,
  onToggleStar,
}: LibraryListViewProps) {
  const { t } = useLingui();

  return (
    <div className="flex flex-col gap-5 pb-4">
      {groups.map((group) => (
        <section key={group.label} className="flex flex-col gap-2">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-label font-medium text-muted-foreground">{group.label}</h2>
            <span className="font-mono text-label text-muted-foreground tabular-nums">
              {t`${group.items.length} items`}
            </span>
          </div>

          <div className="divide-y divide-border/40 overflow-hidden rounded-3xl border border-border/70 bg-card shadow-xs">
            {group.items.map((item) => {
              const bot = item.botId ? botsById.get(item.botId) : undefined;
              const checked = selectedKeys.has(item.key);
              const starred = isStarred(item);
              const primaryTag = item.tags[0];
              const extBadge = getFileExtBadge(item);
              return (
                <article
                  key={item.key}
                  className="group relative flex items-center justify-between gap-4 px-4 py-3 transition-colors duration-150 hover:bg-muted/45 focus-within:bg-muted/45"
                >
                  <button
                    type="button"
                    aria-label={batchMode ? t`Select ${item.name}` : item.name}
                    onClick={() => onActivate(item)}
                    className="absolute inset-0 z-10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  />

                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    {batchMode ? (
                      <div className="relative z-20">
                        <Checkbox
                          aria-label={t`Select ${item.name}`}
                          checked={checked}
                          onCheckedChange={() => onToggleSelect(item.key)}
                          onClick={(e) => e.stopPropagation()}
                        />
                      </div>
                    ) : null}

                    {item.modality === "image" && item.previewUrl ? (
                      <img
                        src={item.previewUrl}
                        alt={item.name}
                        loading="lazy"
                        decoding="async"
                        className="size-10 shrink-0 rounded-xl object-cover ring-1 ring-border/40"
                      />
                    ) : item.modality === "webpage" ? (
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/50 bg-secondary text-foreground">
                        <Globe className="size-[18px]" />
                      </div>
                    ) : item.modality === "presentation" ? (
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/50 bg-secondary text-foreground">
                        <Monitor className="size-[18px]" />
                      </div>
                    ) : item.modality === "whiteboard" ? (
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/50 bg-muted text-foreground">
                        <Workflow className="size-[18px]" />
                      </div>
                    ) : item.modality === "video" ? (
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-warning/15 text-foreground">
                        {item.subkind === "clip" ? (
                          <Scissors className="size-[18px]" />
                        ) : (
                          <Film className="size-[18px]" />
                        )}
                      </div>
                    ) : item.modality === "doc" ? (
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/50 bg-secondary text-label font-medium text-foreground">
                        {extBadge === "FILE" ? t`TEXT` : extBadge}
                      </div>
                    ) : item.modality === "audio" ? (
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground">
                        <AudioLines className="size-[18px]" />
                      </div>
                    ) : (
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted font-mono text-caption font-medium text-foreground">
                        {extBadge}
                      </div>
                    )}

                    <div className="flex min-w-0 flex-col gap-0.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-body font-semibold leading-5 tracking-[-0.14px] text-foreground">
                          {item.name}
                        </span>
                        {primaryTag ? (
                          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-caption font-medium text-muted-foreground">
                            #{primaryTag}
                          </span>
                        ) : item.modality === "image" || item.modality === "doc" ? (
                          <span className="shrink-0 rounded-md bg-secondary px-1.5 py-0.5 font-mono text-caption text-foreground">
                            {extBadge}
                          </span>
                        ) : null}
                      </div>
                      <p className="truncate text-label leading-[18px] text-muted-foreground tabular-nums">
                        {formatLibraryBytes(item.sizeBytes)}
                        {item.description ? ` · ${item.description}` : ""}
                      </p>
                    </div>
                  </div>

                  <div className="relative z-20 flex shrink-0 items-center gap-2.5 sm:gap-3">
                    {bot ? (
                      <span className="hidden items-center gap-1.5 rounded-full bg-muted/70 px-2.5 py-0.5 text-label font-medium text-muted-foreground sm:inline-flex">
                        <BotAvatar
                          avatarSet={bot.avatarSet}
                          color={bot.color}
                          identity={bot.id}
                          size={14}
                          status={bot.status}
                        />
                        <span>{bot.name}</span>
                      </span>
                    ) : null}

                    <span className="w-11 text-right font-mono text-label text-muted-foreground tabular-nums">
                      {formatTimeHHmm(item.createdAtMs)}
                    </span>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUseInChat(item);
                      }}
                      className="rounded-full bg-primary px-3 py-1 text-label font-medium text-primary-foreground opacity-0 transition-opacity duration-150 hover:bg-primary/90 group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      {t`Use`}
                    </button>

                    <button
                      type="button"
                      aria-label={starred ? t`Unstar` : t`Star`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleStar(item);
                      }}
                      className={`flex size-8 items-center justify-center rounded-full transition-all duration-150 hover:bg-muted ${
                        starred
                          ? "text-warning opacity-100"
                          : "text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      }`}
                    >
                      <Star className="size-4" fill={starred ? "currentColor" : "none"} />
                    </button>

                    <button
                      type="button"
                      aria-label={t`More actions`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenDetail(item);
                      }}
                      className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <MoreHorizontal className="size-4" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
