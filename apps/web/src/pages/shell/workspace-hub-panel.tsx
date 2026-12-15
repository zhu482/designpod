import { t as coreT } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { LoomProjectCoverPreview, LoomProjectSummary } from "@designpod/canvas-contracts/ipc";
import type { Bot, Group, Space } from "@designpod/contracts";
import { BotAvatar, GroupAvatar, ListSearchInput } from "@designpod/ui-web";
import {
  CalendarClock,
  FileText,
  FolderOpen,
  Globe,
  Home,
  LayoutGrid,
  List,
  Pencil,
  Play,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { IconTooltip } from "../../components/IconTooltip";
import { LoomBotHabitsCard } from "./loom/LoomBotHabitsCard";
import type { Panel } from "./right-panel-state";

const PROJECTS_VIEW_STORAGE_KEY = "loom:hub-projects-view";
type HubProjectsViewMode = "card" | "list";

function readInitialViewMode(): HubProjectsViewMode {
  try {
    return localStorage.getItem(PROJECTS_VIEW_STORAGE_KEY) === "list" ? "list" : "card";
  } catch {
    return "card";
  }
}

function formatRelativeTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || ms <= 0) return coreT`Just now`;
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return coreT`Just now`;
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return coreT`${mins}m ago`;
  }
  if (diffSec < 86400) {
    const hours = Math.floor(diffSec / 3600);
    return coreT`${hours}h ago`;
  }
  const days = Math.floor(diffSec / 86400);
  return coreT`${days}d ago`;
}

/**
 * Stitch 3.html-aligned Right Floating Card (`助手主页`):
 * Soft floating header, assistant profile with green dot, full-pill quick actions,
 * 3 compact metric cards, pill-searchable lavender-tinted real Loom project cards,
 * and bottom obsidian CTA pill.
 */
export function WorkspaceHubPanel({
  active,
  activeGroup,
  waitingForReply = false,
  spaces,
  routinesCount,
  loomProjects = [],
  activeLoomProjectId,
  loadingLoomProjects = false,
  onOpenSettings,
  onOpenHabits,
  onOpenRoutines,
  onOpenLibrary,
  onCreateProject,
  onOpenProject,
  onRenameProject,
  onDeleteProject,
  onClose,
}: {
  active: Bot | undefined;
  activeGroup: Group | undefined;
  waitingForReply?: boolean;
  spaces: Space[];
  routinesCount: number;
  loomProjects?: readonly LoomProjectSummary[];
  activeLoomProjectId?: string;
  loadingLoomProjects?: boolean;
  onOpenSettings: () => void;
  onOpenHabits?: () => void;
  onOpenRoutines: () => void;
  onOpenLibrary: () => void;
  onCreateProject: () => void;
  onOpenProject: (projectId: string) => void;
  onRenameProject?: (projectId: string, title: string) => void;
  onDeleteProject?: (projectId: string) => void;
  onOpenSpace?: (spaceId: string) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const { confirm, dialog: confirmDialog } = useConfirm();

  const requestDeleteProject = async (project: LoomProjectSummary) => {
    if (!onDeleteProject) return;
    const ok = await confirm({
      title: t`Delete project "${project.title}"?`,
      description: t`This will permanently remove the project, its canvas content, and its files. This cannot be undone.`,
      confirmLabel: t`Delete`,
    });
    if (ok) onDeleteProject(project.id);
  };
  const [viewMode, setViewMode] = useState<HubProjectsViewMode>(readInitialViewMode);
  const [failedCoverUrls, setFailedCoverUrls] = useState<ReadonlySet<string>>(() => new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const updateViewMode = (next: HubProjectsViewMode) => {
    setViewMode(next);
    try {
      localStorage.setItem(PROJECTS_VIEW_STORAGE_KEY, next);
    } catch {
      /* Storage may be disabled. */
    }
  };

  const markCoverFailed = (url: string) => {
    setFailedCoverUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  const displayName = activeGroup ? activeGroup.name : (active?.name ?? t`Workspace`);
  const roleLabel = activeGroup
    ? t`${activeGroup.members.length} members`
    : t`AI collaborator`;

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return loomProjects;
    return loomProjects.filter(
      (item) => item.title.toLowerCase().includes(q) || (item.goal ?? "").toLowerCase().includes(q),
    );
  }, [loomProjects, query]);

  const totalCards = useMemo(
    () => loomProjects.reduce((sum, p) => sum + (p.cardCount ?? 0), 0),
    [loomProjects],
  );
  const fallbackTeamCount = spaces.reduce((sum, s) => sum + s.bots.length + s.groups.length, 0);

  const commitRename = (projectId: string) => {
    const next = renameDraft.trim();
    setRenamingId(null);
    if (next) onRenameProject?.(projectId, next);
  };

  return (
    <div className="flex h-full flex-col bg-transparent">
      {/* Top Floating Header: Bot Home + circular Close button */}
      <div className="flex h-14 shrink-0 items-center justify-between px-5">
        <div className="flex items-center gap-2">
          <span className="text-body font-semibold tracking-tight text-foreground">
            {t`Bot home`}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <IconTooltip label={t`Close panel`}>
            <button
              type="button"
              aria-label={t`Close panel`}
              onClick={onClose}
              className="flex size-8 items-center justify-center rounded-full bg-muted/70 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </IconTooltip>
        </div>
      </div>

      {/* Scrollable Hub Body */}
      <div className="rk-scroll flex-1 overflow-y-auto px-5 pt-3 pb-4">
        {/* Assistant Profile Summary */}
        <div className="flex items-center gap-3.5">
          <div className="relative shrink-0">
            {activeGroup ? (
              <GroupAvatar members={activeGroup.members} size={46} />
            ) : active ? (
              <BotAvatar
                avatarSet={active.avatarSet}
                color={active.color}
                identity={active.id}
                size={46}
                status={active.status}
              />
            ) : null}
            <span
              aria-hidden="true"
              data-waiting-for-reply={
                waitingForReply ||
                (!activeGroup &&
                  (active?.status === "waiting_input" || active?.status === "waiting_takeover"))
                  ? "true"
                  : undefined
              }
              className={`absolute -bottom-0.5 -end-0.5 size-3 rounded-full ring-2 ring-card ${
                waitingForReply ||
                (!activeGroup &&
                  (active?.status === "waiting_input" || active?.status === "waiting_takeover"))
                  ? "bg-amber-500"
                  : "bg-[#2E9E5B]"
              }`}
            />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[16px] font-semibold text-foreground">{displayName}</h2>
            <p className="mt-0.5 truncate text-label text-muted-foreground">
              {t`${roleLabel} · ${loomProjects.length} projects`}
            </p>
          </div>
        </div>

        {/* Full-pill Secondary Action Buttons */}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onOpenLibrary}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-border/80 bg-muted/50 px-3 text-body-sm font-medium text-foreground transition-colors hover:bg-muted"
          >
            <FolderOpen className="size-3.5 text-muted-foreground" />
            <span>{t`Library`}</span>
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-border/80 bg-muted/50 px-3 text-body-sm font-medium text-foreground transition-colors hover:bg-muted"
          >
            <Settings className="size-3.5 text-muted-foreground" />
            <span>{t`Bot settings`}</span>
          </button>
        </div>

        {/* 3 Compact Metric Cards */}
        <div className="mt-4 grid grid-cols-3 gap-2">
          <div className="rounded-2xl bg-muted/50 p-3">
            <div className="text-caption text-muted-foreground">{t`Projects`}</div>
            <div className="mt-1 text-lg font-semibold tabular-nums text-foreground">
              {loomProjects.length}
            </div>
          </div>
          <div className="rounded-2xl bg-muted/50 p-3">
            <div className="text-caption text-muted-foreground">
              {loomProjects.length > 0 ? t`Canvas cards` : t`Team bots`}
            </div>
            <div className="mt-1 text-lg font-semibold tabular-nums text-foreground">
              {loomProjects.length > 0 ? totalCards : fallbackTeamCount}
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenRoutines}
            className="rounded-2xl bg-muted/50 p-3 text-start transition-colors hover:bg-muted"
          >
            <div className="flex items-center gap-1 text-caption text-muted-foreground">
              <CalendarClock className="size-3" aria-hidden="true" />
              <span>{t`Routines`}</span>
            </div>
            <div className="mt-1 text-lg font-semibold tabular-nums text-foreground">
              {routinesCount}
            </div>
          </button>
        </div>

        {/* Compact Creative Habits Entry Card (never pushes projects off-screen) */}
        {active && !activeGroup && onOpenHabits ? (
          <LoomBotHabitsCard botId={active.id} onOpen={onOpenHabits} />
        ) : null}

        {/* Projects Section Header + View Switcher + Pill Search Bar */}
        <div className="mt-5 flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-1.5">
            <h3 className="text-body-sm font-semibold text-foreground">{t`Projects`}</h3>
            <span className="text-label tabular-nums text-faint-foreground">
              {filteredProjects.length}
            </span>
          </div>
          <fieldset
            aria-label={t`Project view switcher`}
            className="m-0 inline-flex items-center gap-0.5 rounded-full border-0 bg-muted/70 p-0.5"
          >
            <button
              type="button"
              aria-label={t`Card view`}
              aria-pressed={viewMode === "card"}
              title={t`Card view`}
              onClick={() => updateViewMode("card")}
              className={`flex size-6 items-center justify-center rounded-full transition-all ${
                viewMode === "card"
                  ? "bg-card text-foreground shadow-[0_1px_4px_rgba(20,21,24,0.08)]"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <LayoutGrid className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label={t`List view`}
              aria-pressed={viewMode === "list"}
              title={t`List view`}
              onClick={() => updateViewMode("list")}
              className={`flex size-6 items-center justify-center rounded-full transition-all ${
                viewMode === "list"
                  ? "bg-card text-foreground shadow-[0_1px_4px_rgba(20,21,24,0.08)]"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <List className="size-3.5" />
            </button>
          </fieldset>
        </div>

        <ListSearchInput
          query={query}
          setQuery={setQuery}
          label={t`Search projects`}
          placeholder={t`Search projects…`}
          shape="pill"
          size="default"
          surface="muted"
          className="mt-2.5"
        />

        {/* Project Cards or List */}
        <div
          className={viewMode === "list" ? "mt-3 flex flex-col gap-2" : "mt-3 flex flex-col gap-3"}
        >
          {loadingLoomProjects && loomProjects.length === 0 ? (
            <div className="rounded-2xl border border-border/60 bg-muted/30 p-5 text-center text-label text-muted-foreground">
              {t`Loading projects…`}
            </div>
          ) : null}
          {filteredProjects.map((project) => {
            const isActive = project.id === activeLoomProjectId;
            const isRenaming = renamingId === project.id;
            const cardsSummary = t`${project.cardCount} cards`;
            const finalSummary = project.deliverableCount
              ? t` · ${project.deliverableCount} final`
              : "";
            const subtitle = `${cardsSummary}${finalSummary}${project.goal ? ` · ${project.goal}` : ""}`;
            const cover = project.coverPreview;
            const hasUsableImage = Boolean(cover?.imageUrl && !failedCoverUrls.has(cover.imageUrl));

            if (viewMode === "list") {
              return (
                <div
                  key={project.id}
                  className={`group flex items-center gap-3 rounded-2xl border bg-card px-3 py-2.5 text-start transition-all ${
                    isActive
                      ? "border-primary/80 ring-1 ring-primary/15 shadow-[0_4px_14px_rgba(20,21,24,0.07)]"
                      : "border-border/70 shadow-[0_1px_6px_rgba(20,21,24,0.03)] hover:border-foreground/20 hover:shadow-[0_4px_12px_rgba(20,21,24,0.05)]"
                  }`}
                >
                  <button
                    type="button"
                    aria-current={isActive ? "true" : undefined}
                    onClick={() => onOpenProject(project.id)}
                    className="relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border/60 bg-muted/40"
                  >
                    <ProjectListThumb
                      title={project.title}
                      cover={cover}
                      hasUsableImage={hasUsableImage}
                      onImageError={markCoverFailed}
                    />
                  </button>
                  <div className="min-w-0 flex-1">
                    {isRenaming ? (
                      <input
                        type="text"
                        value={renameDraft}
                        autoFocus
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => commitRename(project.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commitRename(project.id);
                          if (e.key === "Escape") setRenamingId(null);
                        }}
                        className="w-full rounded-lg border border-ring bg-background px-2 py-0.5 text-body-sm text-foreground outline-none"
                      />
                    ) : (
                      <button
                        type="button"
                        aria-current={isActive ? "true" : undefined}
                        onClick={() => onOpenProject(project.id)}
                        className="block w-full text-start"
                      >
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-body-sm font-semibold text-foreground">
                            {project.title}
                          </span>
                          {isActive ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-caption font-medium text-primary-foreground">
                              <span
                                aria-hidden="true"
                                className="size-1.5 rounded-full bg-success"
                              />
                              <span>{t`Current`}</span>
                            </span>
                          ) : null}
                        </span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-label text-muted-foreground">
                          <span className="truncate">{t`${project.cardCount} cards`}</span>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0 tabular-nums text-faint-foreground">
                            {formatRelativeTime(project.updatedAt)}
                          </span>
                        </span>
                      </button>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                    {onRenameProject ? (
                      <button
                        type="button"
                        title={t`Rename project`}
                        aria-label={t`Rename project`}
                        onClick={() => {
                          setRenamingId(project.id);
                          setRenameDraft(project.title);
                        }}
                        className="flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <Pencil className="size-3" />
                      </button>
                    ) : null}
                    {onDeleteProject && loomProjects.length > 1 ? (
                      <button
                        type="button"
                        title={t`Delete project`}
                        aria-label={t`Delete project`}
                        onClick={() => void requestDeleteProject(project)}
                        className="flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            }

            return (
              <div
                key={project.id}
                className={`group overflow-hidden rounded-2xl border bg-card text-start transition-all ${
                  isActive
                    ? "border-primary/80 ring-1 ring-primary/15 shadow-[0_6px_20px_rgba(20,21,24,0.08)]"
                    : "border-border/70 shadow-[0_2px_10px_rgba(20,21,24,0.03)] hover:border-foreground/20 hover:shadow-[0_6px_20px_rgba(20,21,24,0.06)]"
                }`}
              >
                <button
                  type="button"
                  aria-current={isActive ? "true" : undefined}
                  onClick={() => onOpenProject(project.id)}
                  className="block w-full text-start"
                >
                  <ProjectCardCover
                    title={project.title}
                    cover={cover}
                    hasUsableImage={hasUsableImage}
                    onImageError={markCoverFailed}
                  />
                </button>
                <div className="px-3.5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    {isRenaming ? (
                      <input
                        type="text"
                        value={renameDraft}
                        autoFocus
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => commitRename(project.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commitRename(project.id);
                          if (e.key === "Escape") setRenamingId(null);
                        }}
                        className="min-w-0 flex-1 rounded-lg border border-ring bg-background px-2 py-0.5 text-body-sm text-foreground outline-none"
                      />
                    ) : (
                      <button
                        type="button"
                        aria-current={isActive ? "true" : undefined}
                        onClick={() => onOpenProject(project.id)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 text-start"
                      >
                        <span className="truncate text-body-sm font-semibold text-foreground">
                          {project.title}
                        </span>
                        {isActive ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-caption font-medium text-primary-foreground">
                            <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
                            <span>{t`Current`}</span>
                          </span>
                        ) : null}
                      </button>
                    )}
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                      {onRenameProject ? (
                        <button
                          type="button"
                          title={t`Rename project`}
                          aria-label={t`Rename project`}
                          onClick={() => {
                            setRenamingId(project.id);
                            setRenameDraft(project.title);
                          }}
                          className="flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <Pencil className="size-3" />
                        </button>
                      ) : null}
                      {onDeleteProject && loomProjects.length > 1 ? (
                        <button
                          type="button"
                          title={t`Delete project`}
                          aria-label={t`Delete project`}
                          onClick={() => void requestDeleteProject(project)}
                          className="flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-label text-muted-foreground">
                    <span className="truncate">{subtitle}</span>
                    <span className="shrink-0 tabular-nums text-faint-foreground">
                      {formatRelativeTime(project.updatedAt)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom Full-Width Obsidian Pill CTA */}
      <div className="shrink-0 border-t border-border/60 px-5 py-3.5">
        <button
          type="button"
          onClick={onCreateProject}
          className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-body-sm font-medium text-primary-foreground shadow-[0_4px_16px_rgba(20,21,24,0.14)] transition-all hover:bg-primary-hover active:scale-[0.99]"
        >
          <Plus className="size-4" />
          <span>{t`New project`}</span>
        </button>
      </div>
      {confirmDialog}
    </div>
  );
}

/** Back bar shown at the top of settings/routines inside the right panel so users can jump back to Bot home or parent view. */
export function RightPanelSubHeader({
  title,
  subTitle,
  onBack,
  onBackToParent,
  onClose,
}: {
  title: string;
  subTitle?: ReactNode;
  onBack: () => void;
  onBackToParent?: () => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-4">
      <div className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-body-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <Home className="size-3.5" aria-hidden="true" />
          <span>{t`Bot home`}</span>
        </button>
        <span className="shrink-0 text-faint-foreground">/</span>
        {subTitle ? (
          <>
            <button
              type="button"
              onClick={onBackToParent}
              className="inline-flex shrink-0 items-center rounded-full px-2 py-1 text-body-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {title}
            </button>
            <span className="shrink-0 text-faint-foreground">/</span>
            <span className="truncate text-body-sm font-semibold text-foreground">{subTitle}</span>
          </>
        ) : (
          <span className="truncate text-body-sm font-semibold text-foreground">{title}</span>
        )}
      </div>
      <IconTooltip label={t`Close panel`}>
        <button
          type="button"
          aria-label={t`Close panel`}
          onClick={onClose}
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted/70 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </IconTooltip>
    </div>
  );
}

export function panelTitleFor(panel: Panel): string {
  switch (panel) {
    case "settings":
      return coreT`Bot settings`;
    case "group-settings":
      return coreT`Group settings`;
    case "create-group":
      return coreT`New group`;
    case "pages":
      return coreT`Pages`;
    default:
      return coreT`Bot home`;
  }
}

function ProjectCardCover({
  title,
  cover,
  hasUsableImage,
  onImageError,
}: {
  title: string;
  cover?: LoomProjectCoverPreview;
  hasUsableImage: boolean;
  onImageError: (url: string) => void;
}) {
  if (hasUsableImage && cover?.imageUrl) {
    return (
      <div className="relative h-28 w-full overflow-hidden bg-muted/40">
        <img
          src={cover.imageUrl}
          alt={cover.title || title}
          loading="lazy"
          decoding="async"
          onError={() => onImageError(cover.imageUrl!)}
          className="size-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
        />
        {cover.kind === "video" ? (
          <span className="absolute bottom-2 end-2 flex size-7 items-center justify-center rounded-full bg-card/90 text-foreground shadow-sm backdrop-blur-md">
            <Play className="size-3.5 fill-current" />
          </span>
        ) : null}
      </div>
    );
  }

  if (cover && (cover.kind === "doc" || cover.kind === "html") && (cover.title || cover.excerpt)) {
    const Icon = cover.kind === "html" ? Globe : FileText;
    return (
      <div className="relative flex h-28 items-center justify-center overflow-hidden bg-muted/40 p-3">
        <div className="flex h-full w-full flex-col justify-between rounded-xl border border-border/60 bg-card p-2.5 shadow-xs transition-transform duration-200 group-hover:scale-[1.02]">
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Icon className="size-3.5 shrink-0" />
            <span className="truncate text-label font-medium text-foreground">
              {cover.title || title}
            </span>
          </div>
          {cover.excerpt ? (
            <p className="line-clamp-2 text-caption leading-4 text-muted-foreground">
              {cover.excerpt}
            </p>
          ) : (
            <div className="space-y-1.5">
              <div className="h-1.5 w-4/5 rounded-full bg-foreground/10" />
              <div className="h-1.5 w-3/5 rounded-full bg-foreground/10" />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-28 items-center justify-center overflow-hidden bg-gradient-to-br from-[#F4F2F7] via-white to-[#F4F2F7]/60 dark:from-[#26282E] dark:via-[#1E2025] dark:to-[#26282E]/80">
      <div className="flex items-center gap-3 opacity-90 transition-transform duration-200 group-hover:scale-[1.03]">
        <div className="h-12 w-20 rounded-xl border border-border/60 bg-card p-2 shadow-xs">
          <div className="h-2 w-10 rounded-full bg-[#C7BEDB]/70" />
          <div className="mt-2 h-1.5 w-14 rounded-full bg-foreground/10" />
          <div className="mt-1.5 h-1.5 w-9 rounded-full bg-foreground/10" />
        </div>
        <div className="h-px w-4 bg-border" />
        <div className="h-10 w-14 rounded-xl border border-border/60 bg-card p-2 shadow-xs">
          <div className="h-2 w-7 rounded-full bg-[#F0B699]/70" />
          <div className="mt-2 h-1.5 w-9 rounded-full bg-foreground/10" />
        </div>
      </div>
    </div>
  );
}

function ProjectListThumb({
  title,
  cover,
  hasUsableImage,
  onImageError,
}: {
  title: string;
  cover?: LoomProjectCoverPreview;
  hasUsableImage: boolean;
  onImageError: (url: string) => void;
}) {
  if (hasUsableImage && cover?.imageUrl) {
    return (
      <>
        <img
          src={cover.imageUrl}
          alt={cover.title || title}
          loading="lazy"
          decoding="async"
          onError={() => onImageError(cover.imageUrl!)}
          className="size-full object-cover"
        />
        {cover.kind === "video" ? (
          <span className="absolute inset-0 flex items-center justify-center bg-background/20 text-foreground">
            <Play className="size-3 fill-current" />
          </span>
        ) : null}
      </>
    );
  }
  if (cover?.kind === "html") {
    return <Globe className="size-4 text-muted-foreground" />;
  }
  if (cover?.kind === "doc") {
    return <FileText className="size-4 text-muted-foreground" />;
  }
  return (
    <div className="flex items-center gap-1 opacity-80">
      <div className="h-5 w-4 rounded-sm border border-border/70 bg-card p-0.5">
        <div className="h-1 w-2 rounded-full bg-foreground/20" />
        <div className="mt-1 h-0.5 w-2.5 rounded-full bg-foreground/10" />
      </div>
      <div className="h-4 w-3 rounded-sm border border-border/70 bg-card p-0.5">
        <div className="h-1 w-1.5 rounded-full bg-foreground/20" />
      </div>
    </div>
  );
}
