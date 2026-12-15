import { accountDisplay } from "@designpod/core";
import { useLingui } from "@lingui/react/macro";
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  GripVertical,
  Paperclip,
  Pencil as SquarePen,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import type { QueuedComposerMessage } from "../../../lib/composer/composer-queue";
import { UserAvatar } from "../chat/user-author-badge";

export function ComposerQueueTray({
  items,
  paused,
  running,
  busy = false,
  meId,
  canManageAll = false,
  activeRunUserId = null,
  onSendNow,
  onUpdateText,
  onReorder,
  onRemove,
  onResume,
  onClear,
}: {
  items: readonly QueuedComposerMessage[];
  paused: boolean;
  running: boolean;
  busy?: boolean;
  meId?: string;
  canManageAll?: boolean;
  activeRunUserId?: string | null;
  onSendNow: (id: string) => void;
  onUpdateText: (id: string, nextText: string) => void;
  onReorder: (fromId: string, toId: string) => void;
  onRemove: (id: string) => void;
  onResume: () => void;
  onClear: () => void;
}) {
  const { t } = useLingui();
  const [collapsed, setCollapsed] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  if (items.length === 0) return null;

  const firstItem = items[0]!;
  const firstPreview =
    firstItem.displayText.trim() || firstItem.fileNames[0] || t`Attachment message`;
  const firstAuthorLabel = firstItem.author
    ? accountDisplay(
        { name: firstItem.author.name, image: firstItem.author.image ?? null },
        firstItem.author.name,
      ).label
    : null;
  const hasOwnItems = !meId || items.some((item) => !item.author || item.author.id === meId);
  const otherRunBlockingSendNow =
    running && Boolean(activeRunUserId && meId && activeRunUserId !== meId);

  const commitEdit = (id: string) => {
    const trimmed = editValue.trim();
    if (trimmed) {
      onUpdateText(id, trimmed);
    }
    setEditingId(null);
  };

  return (
    <section
      data-testid="composer-queue-tray"
      aria-label={t`Queued messages`}
      className="mx-5 overflow-hidden rounded-t-[16px] border border-b-0 border-border/80 bg-muted/95 shadow-[0_-4px_16px_rgba(20,21,24,0.06)] backdrop-blur-md transition-colors duration-150"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            aria-hidden="true"
            className={`size-1.5 shrink-0 rounded-full bg-amber-600 dark:bg-amber-400 ${running && !paused ? "animate-pulse" : ""}`}
          />
          <span className="whitespace-nowrap text-label font-medium leading-4 tracking-[0.1px] text-foreground">
            {t`Queue`}
          </span>
          <span
            data-testid="queue-count"
            className="rounded-full border border-border/70 bg-card px-1.5 py-0.5 font-mono text-caption leading-none tabular-nums text-foreground"
          >
            {items.length}
          </span>
          {paused ? (
            <span className="shrink-0 rounded-full bg-amber-500/12 px-1.5 py-0.5 text-caption font-medium leading-none text-amber-700 dark:text-amber-300">
              {t`Paused`}
            </span>
          ) : null}
          {collapsed ? (
            <button
              type="button"
              data-testid="queue-collapsed-preview"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setCollapsed(false)}
              className="flex min-w-0 items-center gap-1.5 rounded-full border border-border/70 bg-card px-2 py-0.5 transition-colors hover:border-foreground/25 focus:outline-none"
            >
              <span className="shrink-0 font-mono text-caption text-muted-foreground">{t`Next`}</span>
              {firstItem.author ? <UserAvatar author={firstItem.author} size="xs" /> : null}
              {firstAuthorLabel ? (
                <span className="shrink-0 text-caption font-medium text-muted-foreground">
                  {firstAuthorLabel}
                </span>
              ) : null}
              <span className="truncate text-label text-foreground">{firstPreview}</span>
            </button>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {paused && !running ? (
            <button
              type="button"
              data-testid="queue-resume-btn"
              onMouseDown={(event) => event.preventDefault()}
              onClick={onResume}
              className="h-6 rounded-full bg-primary px-2.5 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus:outline-none"
            >
              {t`Resume`}
            </button>
          ) : null}
          <button
            type="button"
            data-testid="queue-collapse-toggle"
            aria-label={collapsed ? t`Expand queue` : t`Collapse queue`}
            aria-expanded={!collapsed}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setCollapsed((prev) => !prev)}
            className="flex h-6 items-center gap-0.5 rounded-full px-2 text-label font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground focus:outline-none"
          >
            <span>{collapsed ? t`Expand` : t`Collapse`}</span>
            {collapsed ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </button>
          {hasOwnItems ? (
            <button
              type="button"
              data-testid="queue-clear-btn"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setEditingId(null);
                onClear();
              }}
              className="h-6 rounded-full px-2 text-label font-medium text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive focus:outline-none"
            >
              {t`Clear`}
            </button>
          ) : null}
        </div>
      </div>

      {!collapsed ? (
        <div className="relative">
          <div className="loom-no-scrollbar flex max-h-[144px] flex-col gap-1.5 overflow-y-auto px-2 pb-2">
            {items.map((item, index) => {
              const isNext = index === 0;
              const isOwn = !meId || !item.author || item.author.id === meId;
              const canEdit = isOwn;
              const canRemove = isOwn || canManageAll;
              const canDrag = !editingId && (isOwn || canManageAll);
              const isEditing = editingId === item.id && canEdit;
              const isDragged = draggedId === item.id;
              const isDragTarget = dragOverId === item.id && draggedId !== null && !isDragged;
              const preview = item.displayText.trim() || item.fileNames[0] || t`Attachment message`;
              const authorName = item.author
                ? accountDisplay(
                    { name: item.author.name, image: item.author.image ?? null },
                    item.author.name,
                  ).label
                : null;
              const hasAnyAction = canEdit || canRemove;

              return (
                // biome-ignore lint/a11y/noStaticElementInteractions: queue item acts as drag-and-drop reorder row
                <div
                  key={item.id}
                  data-testid="composer-queue-item"
                  data-queue-id={item.id}
                  data-own-item={isOwn ? "true" : "false"}
                  draggable={canDrag}
                  onDragStart={(event) => {
                    if (!canDrag) return;
                    setDraggedId(item.id);
                    if (event.dataTransfer) {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", item.id);
                    }
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    if (draggedId !== item.id) {
                      setDragOverId(item.id);
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverId === item.id) {
                      setDragOverId(null);
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const fromId = draggedId ?? (event.dataTransfer?.getData("text/plain") || null);
                    setDraggedId(null);
                    setDragOverId(null);
                    if (fromId && fromId !== item.id) {
                      onReorder(fromId, item.id);
                    }
                  }}
                  onDragEnd={() => {
                    setDraggedId(null);
                    setDragOverId(null);
                  }}
                  className={`group/qitem flex items-center justify-between gap-2 rounded-[12px] border bg-card py-1.5 pl-2 pr-1.5 transition-colors duration-150 hover:border-foreground/25 ${
                    isNext ? "border-border" : "border-border/60"
                  } ${canDrag ? "cursor-grab active:cursor-grabbing" : ""} ${
                    isDragged ? "opacity-40" : ""
                  } ${isDragTarget ? "ring-1 ring-primary" : ""}`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    {canDrag ? (
                      <span
                        title={t`Drag to reorder`}
                        aria-hidden="true"
                        className="shrink-0 select-none text-muted-foreground/60 opacity-40 transition-opacity duration-150 group-hover/qitem:opacity-85 group-hover/qitem:text-muted-foreground"
                      >
                        <GripVertical className="size-3.5" />
                      </span>
                    ) : (
                      <span aria-hidden="true" className="w-3.5 shrink-0" />
                    )}
                    <span
                      className={`flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-caption tabular-nums ${
                        isNext
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {index + 1}
                    </span>
                    {item.author ? (
                      <span
                        data-testid="queue-item-author"
                        className="flex shrink-0 items-center gap-1 rounded-full bg-muted/70 py-0.5 pl-0.5 pr-1.5"
                      >
                        <UserAvatar author={item.author} size="xs" />
                        <span className="max-w-[72px] truncate text-caption font-medium text-muted-foreground">
                          {authorName}
                        </span>
                      </span>
                    ) : null}
                    {isEditing ? (
                      <input
                        type="text"
                        data-testid="queue-item-edit-input"
                        // biome-ignore lint/a11y/noAutofocus: focuses inline editor immediately after clicking Edit
                        autoFocus
                        value={editValue}
                        onChange={(event) => setEditValue(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            commitEdit(item.id);
                          } else if (event.key === "Escape") {
                            event.preventDefault();
                            setEditingId(null);
                          }
                        }}
                        className="w-full rounded-[6px] border border-input bg-muted px-2 py-0.5 text-label text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                      />
                    ) : (
                      <>
                        <span className="min-w-0 flex-1 truncate pl-0.5 text-label leading-[18px] text-foreground">
                          {preview}
                        </span>
                        {item.fileNames.length > 0 ? (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-muted px-1.5 py-0.5 text-caption text-muted-foreground">
                            <Paperclip className="size-2.5" />
                            <span>{item.fileNames.length}</span>
                          </span>
                        ) : null}
                        {item.contextLabels[0] ? (
                          <span className="hidden max-w-[110px] shrink-0 truncate rounded-full bg-muted px-1.5 py-0.5 text-caption text-muted-foreground sm:inline-block">
                            {item.contextLabels[0]}
                          </span>
                        ) : null}
                      </>
                    )}
                  </div>

                  {hasAnyAction ? (
                    <div
                      className={`flex shrink-0 items-center gap-1 ${
                        isEditing
                          ? "opacity-100"
                          : "opacity-45 transition-opacity duration-150 focus-within:opacity-100 group-hover/qitem:opacity-100"
                      }`}
                    >
                      {isEditing ? (
                        <button
                          type="button"
                          data-testid="queue-item-save"
                          aria-label={t`Save changes`}
                          title={t`Save`}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => commitEdit(item.id)}
                          className="flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground focus:outline-none"
                        >
                          <Check className="size-3.5" />
                        </button>
                      ) : (
                        <>
                          {isOwn ? (
                            <button
                              type="button"
                              data-testid="queue-item-send-now"
                              aria-label={t`Send now`}
                              title={
                                otherRunBlockingSendNow
                                  ? t`Another member's task is running`
                                  : t`Stop current run and send now`
                              }
                              disabled={busy || otherRunBlockingSendNow}
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => onSendNow(item.id)}
                              className="flex size-6 items-center justify-center rounded-full bg-transparent text-muted-foreground transition-colors duration-150 group-hover/qitem:bg-muted hover:!bg-primary hover:!text-primary-foreground focus:outline-none disabled:pointer-events-none disabled:opacity-40"
                            >
                              <ArrowUp className="size-3.5" />
                            </button>
                          ) : null}
                          {canEdit ? (
                            <button
                              type="button"
                              data-testid="queue-item-edit"
                              aria-label={t`Edit queued message`}
                              title={t`Edit`}
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => {
                                setEditingId(item.id);
                                setEditValue(item.displayText);
                              }}
                              className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground focus:outline-none"
                            >
                              <SquarePen className="size-3.5" />
                            </button>
                          ) : null}
                          {canRemove ? (
                            <button
                              type="button"
                              data-testid="queue-item-remove"
                              aria-label={t`Remove queued message`}
                              title={t`Remove`}
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => {
                                if (editingId === item.id) setEditingId(null);
                                onRemove(item.id);
                              }}
                              className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-destructive/15 hover:text-destructive focus:outline-none"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          {items.length > 3 ? (
            <div
              data-testid="queue-scroll-fade"
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-muted to-transparent"
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
