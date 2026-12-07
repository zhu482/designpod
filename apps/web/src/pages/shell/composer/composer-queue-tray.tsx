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
import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import type { QueuedComposerMessage } from "../../../lib/composer/composer-queue";

export function ComposerQueueTray({
  items,
  paused,
  running,
  busy = false,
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
  const firstPreview = firstItem.displayText.trim() || firstItem.fileNames[0] || t`Attachment message`;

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
      className="mx-5 overflow-hidden rounded-t-[16px] border border-b-0 border-[#E6E7EB]/85 bg-[#F5F5F7]/95 shadow-[0_-4px_16px_rgba(20,21,24,0.06)] backdrop-blur-md transition-colors duration-150 dark:border-border/80 dark:bg-muted/95"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            aria-hidden="true"
            className={`size-1.5 shrink-0 rounded-full bg-[#C47000] ${running && !paused ? "animate-pulse" : ""}`}
          />
          <span className="whitespace-nowrap text-label font-medium leading-4 tracking-[0.1px] text-foreground">
            {t`Queue`}
          </span>
          <span
            data-testid="queue-count"
            className="rounded-full border border-[#E6E7EB]/70 bg-white px-1.5 py-0.5 font-mono text-caption leading-none tabular-nums text-foreground dark:border-border/70 dark:bg-card"
          >
            {items.length}
          </span>
          {paused ? (
            <span className="shrink-0 rounded-full bg-[#C47000]/12 px-1.5 py-0.5 text-caption font-medium leading-none text-[#C47000] dark:text-amber-300">
              {t`Paused`}
            </span>
          ) : null}
          {collapsed ? (
            <button
              type="button"
              data-testid="queue-collapsed-preview"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setCollapsed(false)}
              className="flex min-w-0 items-center gap-1.5 rounded-full border border-[#E6E7EB]/70 bg-white px-2 py-0.5 transition-colors hover:border-foreground/25 focus:outline-none dark:border-border/70 dark:bg-card"
            >
              <span className="shrink-0 font-mono text-caption text-muted-foreground">{t`Next`}</span>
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
              className="h-6 rounded-full bg-[#141518] px-2.5 text-caption font-medium text-white transition-colors hover:bg-[#26282E] focus:outline-none dark:bg-primary dark:text-primary-foreground"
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
            className="flex h-6 items-center gap-0.5 rounded-full px-2 text-label font-medium text-muted-foreground transition-colors hover:bg-white hover:text-foreground focus:outline-none dark:hover:bg-card"
          >
            <span>{collapsed ? t`Expand` : t`Collapse`}</span>
            {collapsed ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </button>
          <button
            type="button"
            data-testid="queue-clear-btn"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setEditingId(null);
              onClear();
            }}
            className="h-6 rounded-full px-2 text-label font-medium text-muted-foreground transition-colors hover:bg-[#FFDAD6]/60 hover:text-[#BA1A1A] focus:outline-none dark:hover:bg-destructive/15 dark:hover:text-destructive"
          >
            {t`Clear`}
          </button>
        </div>
      </div>

      {!collapsed ? (
        <div className="relative">
          <div className="loom-no-scrollbar flex max-h-[144px] flex-col gap-1.5 overflow-y-auto px-2 pb-2">
            {items.map((item, index) => {
              const isNext = index === 0;
              const isEditing = editingId === item.id;
              const isDragged = draggedId === item.id;
              const isDragTarget = dragOverId === item.id && draggedId !== null && !isDragged;
              const preview = item.displayText.trim() || item.fileNames[0] || t`Attachment message`;

              return (
                <div
                  key={item.id}
                  data-testid="composer-queue-item"
                  data-queue-id={item.id}
                  draggable={!isEditing}
                  onDragStart={(event) => {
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
                  className={`group/qitem flex items-center justify-between gap-2 rounded-[12px] border bg-white py-1.5 pl-2 pr-1.5 transition-colors duration-150 hover:border-[#8E929B]/60 dark:bg-card ${
                    isNext
                      ? "border-[#E6E7EB] dark:border-border"
                      : "border-[#E6E7EB]/60 dark:border-border/60"
                  } ${!isEditing ? "cursor-grab active:cursor-grabbing" : ""} ${
                    isDragged ? "opacity-40" : ""
                  } ${isDragTarget ? "ring-1 ring-[#141518] dark:ring-primary" : ""}`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span
                      title={t`Drag to reorder`}
                      aria-hidden="true"
                      className="shrink-0 select-none text-[#8E929B] opacity-40 transition-opacity duration-150 group-hover/qitem:opacity-85 group-hover/qitem:text-[#5B5E66] dark:text-muted-foreground/60 dark:group-hover/qitem:text-muted-foreground"
                    >
                      <GripVertical className="size-3.5" />
                    </span>
                    <span
                      className={`flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-caption tabular-nums ${
                        isNext
                          ? "bg-[#141518] text-white dark:bg-primary dark:text-primary-foreground"
                          : "bg-[#EFEFF2] text-[#5B5E66] dark:bg-muted dark:text-muted-foreground"
                      }`}
                    >
                      {index + 1}
                    </span>
                    {isEditing ? (
                      <input
                        type="text"
                        data-testid="queue-item-edit-input"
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
                        className="w-full rounded-[6px] border border-[#E6E7EB] bg-[#F5F5F7] px-2 py-0.5 text-label text-foreground focus:outline-none focus:ring-1 focus:ring-[#141518] dark:border-input dark:bg-muted dark:focus:ring-primary"
                      />
                    ) : (
                      <>
                        <span className="min-w-0 flex-1 truncate pl-0.5 text-label leading-[18px] text-foreground">
                          {preview}
                        </span>
                        {item.fileNames.length > 0 ? (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#F5F5F7] px-1.5 py-0.5 text-caption text-muted-foreground dark:bg-muted">
                            <Paperclip className="size-2.5" />
                            <span>{item.fileNames.length}</span>
                          </span>
                        ) : null}
                        {item.contextLabels[0] ? (
                          <span className="hidden max-w-[110px] shrink-0 truncate rounded-full bg-[#F5F5F7] px-1.5 py-0.5 text-caption text-muted-foreground sm:inline-block dark:bg-muted">
                            {item.contextLabels[0]}
                          </span>
                        ) : null}
                      </>
                    )}
                  </div>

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
                        className="flex size-6 items-center justify-center rounded-full bg-[#141518] text-white focus:outline-none dark:bg-primary dark:text-primary-foreground"
                      >
                        <Check className="size-3.5" />
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          data-testid="queue-item-send-now"
                          aria-label={t`Send now`}
                          title={t`Stop current run and send now`}
                          disabled={busy}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => onSendNow(item.id)}
                          className="flex size-6 items-center justify-center rounded-full bg-transparent text-[#5B5E66] transition-colors duration-150 group-hover/qitem:bg-[#F5F5F7] hover:!bg-[#141518] hover:!text-white focus:outline-none disabled:pointer-events-none disabled:opacity-40 dark:text-muted-foreground dark:group-hover/qitem:bg-muted dark:hover:!bg-primary dark:hover:!text-primary-foreground"
                        >
                          <ArrowUp className="size-3.5" />
                        </button>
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
                          className="flex size-6 items-center justify-center rounded-full text-[#5B5E66] transition-colors duration-150 hover:bg-[#EFEFF2] hover:text-[#141518] focus:outline-none dark:text-muted-foreground dark:hover:bg-muted dark:hover:text-foreground"
                        >
                          <SquarePen className="size-3.5" />
                        </button>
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
                          className="flex size-6 items-center justify-center rounded-full text-[#5B5E66] transition-colors duration-150 hover:bg-[#FFDAD6]/65 hover:text-[#BA1A1A] focus:outline-none dark:text-muted-foreground dark:hover:bg-destructive/15 dark:hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {items.length > 3 ? (
            <div
              data-testid="queue-scroll-fade"
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-[#F5F5F7] to-transparent dark:from-muted"
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
