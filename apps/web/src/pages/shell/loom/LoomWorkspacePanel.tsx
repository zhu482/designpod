import "@loom/components/styles.css";
import "./loom-host.css";

import {
  buildLoomFileUrl,
  isReasoningFilePath,
  isTimelineManifestPath,
  type LoomAgentTaskDisplay,
  type LoomArtifactResource,
  LoomCanvasHost,
  type LoomCanvasHostProps,
  type LoomCanvasObjectReference,
  LoomDocumentDetailWorkspace,
  LoomPresentationDetailWorkspace,
  LoomProjectArchiveDrawer,
  LoomReasoningDetailWorkspace,
  LoomStoryboardDetailWorkspace,
  LoomTableDetailWorkspace,
  LoomVideoDetailWorkspace,
  LoomWebDetailWorkspace,
} from "@loom/canvas-host";
import {
  type CanvasTableData,
  isBinarySpreadsheetFile,
  isSpreadsheetFile,
} from "@loom/contracts";
import type { LoomProjectMeta, LoomProjectMetaPatchInput, LoomProjectSummary } from "@loom/contracts/ipc";
import type { Bot, Group, ThreadMessage } from "@rakazo/contracts";
import { BotAvatar, Button, GroupAvatar, humanizeUiError, toast } from "@rakazo/ui-web";
import {
  CalendarClock,
  ClipboardList,
  FileCode2,
  FileText,
  Film,
  FolderOpen,
  Home,
  Image as ImageIcon,
  Layers,
  Monitor,
  Pencil,
  Plus,
  Search,
  Settings,
  Table2,
  Trash2,
  Workflow,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IconTooltip } from "../../../components/IconTooltip";
import {
  createRakazoLoomBackend,
  createRakazoLoomPorts,
  loomProjectsApi,
} from "../../../lib/loom/loom-api-client";

type OpenFileTabKind =
  | "document"
  | "reasoning"
  | "presentation"
  | "webpage"
  | "storyboard"
  | "video"
  | "table"
  | "image"
  | "raw";

interface OpenFileTab {
  readonly path: string;
  readonly name: string;
  readonly kind: OpenFileTabKind;
  readonly content: string;
  readonly mimeType: string;
  readonly tableData?: CanvasTableData;
}

export interface LoomWorkspacePanelProps {
  active: Bot | undefined;
  activeGroup: Group | undefined;
  bots: readonly Bot[];
  routinesCount: number;
  transcript: readonly ThreadMessage[];
  onSendMessage: (text: string) => Promise<void>;
  onStageAttachments: (files: readonly File[]) => void;
  onOpenSettings: () => void;
  onOpenRoutines: () => void;
  onOpenLibrary: () => void;
  onClose: () => void;
}

function inferTabKind(filePath: string, content: string, mimeType?: string): OpenFileTabKind {
  const lower = filePath.toLowerCase();
  if (isReasoningFilePath(filePath) || /\.(?:reasoning|sketch)\.json$/i.test(lower)) {
    return "reasoning";
  }
  if (/\.storyboard\.json$/i.test(lower)) return "storyboard";
  if (isTimelineManifestPath(filePath) || /\.(mp4|webm|mov|m4v)$/i.test(lower) || mimeType?.startsWith("video/")) {
    return "video";
  }
  if (/\.(png|jpe?g|webp|gif|avif|svg)$/i.test(lower) || mimeType?.startsWith("image/")) {
    return "image";
  }
  if (/\.html?$/i.test(lower) || mimeType === "text/html") {
    if (
      /data-loom-slide|class=["'][^"']*\bloom-slide\b/i.test(content) ||
      /(?:^|\/)(?:presentations?|decks?|slides?|ppt)\//i.test(lower) ||
      /canvas-ppt-/i.test(lower)
    ) {
      return "presentation";
    }
    return "webpage";
  }
  if (/\.(md|markdown|txt)$/i.test(lower) || mimeType?.startsWith("text/markdown")) {
    return "document";
  }
  if (isSpreadsheetFile(mimeType ?? "", filePath)) {
    return "table";
  }
  return "raw";
}

function formatRelativeTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || ms <= 0) return "刚刚";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return `${Math.floor(diffSec / 86400)} 天前`;
}

function stageTextIntoRakazoComposer(text: string): void {
  const textarea = document.querySelector<HTMLTextAreaElement>(
    "textarea[data-composer-input], form textarea, [data-testid='composer-input']",
  );
  if (!textarea) return;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
  const existing = textarea.value.trim();
  const next = existing ? `${existing}\n${text}` : text;
  if (setter) setter.call(textarea, next);
  else textarea.value = next;
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  textarea.focus();
}

function tabIcon(kind: OpenFileTabKind) {
  switch (kind) {
    case "document":
      return <FileText className="size-3.5" />;
    case "reasoning":
      return <Workflow className="size-3.5" />;
    case "presentation":
      return <Monitor className="size-3.5" />;
    case "webpage":
      return <FileCode2 className="size-3.5" />;
    case "storyboard":
    case "video":
      return <Film className="size-3.5" />;
    case "table":
      return <Table2 className="size-3.5" />;
    case "image":
      return <ImageIcon className="size-3.5" />;
    default:
      return <FileText className="size-3.5" />;
  }
}

export function LoomWorkspacePanel({
  active,
  activeGroup,
  bots,
  routinesCount,
  transcript,
  onSendMessage,
  onStageAttachments,
  onOpenSettings,
  onOpenRoutines,
  onOpenLibrary,
  onClose,
}: LoomWorkspacePanelProps) {
  const agentId = activeGroup ? `group-${activeGroup.id}` : (active?.id ?? "default");
  const displayName = activeGroup ? activeGroup.name : (active?.name ?? "工作区");
  const roleLabel = activeGroup ? `${activeGroup.members.length} 位成员` : "AI 助手";

  const [view, setView] = useState<"hub" | "canvas">("hub");
  const [projects, setProjects] = useState<readonly LoomProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>("default");
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [query, setQuery] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [projectMeta, setProjectMeta] = useState<LoomProjectMeta | null>(null);
  const [openTabs, setOpenTabs] = useState<OpenFileTab[]>([]);
  const [activeTabPath, setActiveTabPath] = useState<string | null>(null);
  const [rawModeByPath, setRawModeByPath] = useState<Record<string, boolean>>({});
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const botsRef = useRef(bots);
  botsRef.current = bots;
  const transcriptRef = useRef(transcript);
  transcriptRef.current = transcript;
  const onSendMessageRef = useRef(onSendMessage);
  onSendMessageRef.current = onSendMessage;
  const onStageAttachmentsRef = useRef(onStageAttachments);
  onStageAttachmentsRef.current = onStageAttachments;

  const backend = useMemo(
    () =>
      createRakazoLoomBackend({
        getAgents: () => botsRef.current.map((b) => ({ id: b.id, name: b.name })),
      }),
    [],
  );
  const ports = useMemo(() => createRakazoLoomPorts(backend), [backend]);

  const showToast = useCallback((msg: string) => {
    if (/失败|错误|异常|未能|超时|无法/.test(msg)) {
      toast.error(humanizeUiError(msg));
    } else if (/至少需要|请先/.test(msg)) {
      toast.warning(msg);
    } else {
      toast.success(msg);
    }
  }, []);

  const toastAdapter = useMemo(
    () => ({
      success: (message: string) => toast.success(message),
      error: (message: string) => toast.error(humanizeUiError(message)),
    }),
    [],
  );

  const loadProjects = useCallback(async () => {
    setLoadingProjects(true);
    try {
      const res = await loomProjectsApi.listProjects(agentId);
      setProjects(res.projects);
      setActiveProjectId(res.activeProjectId);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "加载项目失败");
    } finally {
      setLoadingProjects(false);
    }
  }, [agentId, showToast]);

  useEffect(() => {
    setView("hub");
    setOpenTabs([]);
    setActiveTabPath(null);
    setDrawerOpen(false);
    void loadProjects();
  }, [agentId, loadProjects]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null,
    [activeProjectId, projects],
  );

  const loadActiveMeta = useCallback(async () => {
    if (!activeProjectId) return;
    try {
      const meta = await loomProjectsApi.getProjectMeta(agentId, activeProjectId);
      setProjectMeta(meta);
    } catch {
      setProjectMeta(null);
    }
  }, [activeProjectId, agentId]);

  useEffect(() => {
    if (view === "canvas") {
      void loadActiveMeta();
    }
  }, [loadActiveMeta, view]);

  const handleOpenProject = useCallback(
    async (projectId: string) => {
      try {
        const res = await loomProjectsApi.selectProject(agentId, projectId);
        setProjects(res.projects);
        setActiveProjectId(res.activeProjectId);
      } catch {
        setActiveProjectId(projectId);
      }
      setOpenTabs([]);
      setActiveTabPath(null);
      setView("canvas");
    },
    [agentId],
  );

  const handleCreateProject = useCallback(async () => {
    try {
      const created = await loomProjectsApi.createProject(agentId);
      await loadProjects();
      setActiveProjectId(created.id);
      setOpenTabs([]);
      setActiveTabPath(null);
      setView("canvas");
      showToast(`已新建项目「${created.title}」`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "新建项目失败");
    }
  }, [agentId, loadProjects, showToast]);

  const handleCommitRename = useCallback(
    async (projectId: string) => {
      const next = renameDraft.trim();
      setRenamingId(null);
      if (!next) return;
      try {
        await loomProjectsApi.renameProject(agentId, projectId, next);
        await loadProjects();
      } catch (error) {
        showToast(error instanceof Error ? error.message : "重命名失败");
      }
    },
    [agentId, loadProjects, renameDraft, showToast],
  );

  const handleDeleteProject = useCallback(
    async (project: LoomProjectSummary) => {
      if (projects.length <= 1) {
        showToast("至少需要保留一个项目");
        return;
      }
      try {
        const res = await loomProjectsApi.deleteProject(agentId, project.id);
        setProjects(res.projects);
        setActiveProjectId(res.activeProjectId);
        showToast(`已删除项目「${project.title}」`);
      } catch (error) {
        showToast(error instanceof Error ? error.message : "删除项目失败");
      }
    },
    [agentId, projects.length, showToast],
  );

  const handleOpenArtifact = useCallback(
    async (resource: LoomArtifactResource) => {
      if (resource.kind !== "project-file") return;
      const filePath = resource.path;
      const existing = openTabs.find((tab) => tab.path === filePath);
      if (existing) {
        setActiveTabPath(filePath);
        return;
      }
      const fileName = filePath.split("/").at(-1) || filePath;
      const isBinary =
        /\.(mp4|webm|mov|m4v|png|jpe?g|webp|gif|avif|svg|xlsx|xlsm|xls)$/i.test(filePath) ||
        isBinarySpreadsheetFile(resource.mimeType ?? "", filePath) ||
        Boolean(resource.mimeType?.startsWith("video/") || resource.mimeType?.startsWith("image/"));
      let content = "";
      if (!isBinary) {
        try {
          const read = await backend.readTextFile(agentId, filePath);
          content = read.content;
        } catch {
          content = "";
        }
      }
      const kind = inferTabKind(filePath, content, resource.mimeType);
      const nextTab: OpenFileTab = {
        path: filePath,
        name: fileName,
        kind,
        content,
        mimeType: resource.mimeType ?? "text/plain",
      };
      setOpenTabs((prev) => [...prev.filter((t) => t.path !== filePath), nextTab]);
      setActiveTabPath(filePath);
    },
    [agentId, backend, openTabs],
  );

  const handleCloseTab = useCallback((path: string) => {
    setOpenTabs((prev) => prev.filter((t) => t.path !== path));
    setActiveTabPath((current) => (current === path ? null : current));
  }, []);

  useEffect(() => {
    const onOpenTableDetail = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          nodeId?: string;
          title?: string;
          tableData?: CanvasTableData;
        }>
      ).detail;
      if (!detail?.nodeId) return;
      const tabPath = `table://${detail.nodeId}`;
      const tabName = detail.title?.trim() || "数据表";
      setOpenTabs((prev) => {
        const nextTab: OpenFileTab = {
          path: tabPath,
          name: tabName,
          kind: "table",
          content: "",
          mimeType: "text/csv",
          ...(detail.tableData ? { tableData: detail.tableData } : {}),
        };
        const exists = prev.some((t) => t.path === tabPath);
        return exists
          ? prev.map((t) => (t.path === tabPath ? nextTab : t))
          : [...prev, nextTab];
      });
      setActiveTabPath(tabPath);
    };
    window.addEventListener("loom:open-table-detail", onOpenTableDetail);
    return () => window.removeEventListener("loom:open-table-detail", onOpenTableDetail);
  }, []);

  const handleStageText = useCallback(
    (text: string) => {
      stageTextIntoRakazoComposer(text);
    },
    [],
  );

  const handleStageCanvasObject = useCallback(
    (ref: LoomCanvasObjectReference) => {
      const hiddenContext = ref.path
        ? `[画布对象：${ref.label}] (${ref.path})`
        : `[画布对象：${ref.label}]`;
      window.dispatchEvent(
        new CustomEvent("loom:stage-composer-context", {
          detail: {
            id: `canvas:${ref.path || ref.label}`,
            kind: "canvas",
            label: ref.label,
            hiddenContext,
          },
        }),
      );
      showToast(`已将「${ref.label}」作为引用标签加入输入框`);
    },
    [showToast],
  );

  const handleSubmitAgentTask = useCallback(
    async (text: string, _display?: LoomAgentTaskDisplay, attachments?: File[]) => {
      if (attachments?.length) {
        onStageAttachmentsRef.current(attachments);
      }
      await onSendMessageRef.current(text);
    },
    [],
  );

  const handleStageChatAttachments = useCallback(async (files: File[]) => {
    if (files.length > 0) {
      onStageAttachmentsRef.current(files);
      showToast(`已添加 ${files.length} 个附件到对话`);
    }
  }, [showToast]);

  const readHostConversation = useCallback(() => {
    return transcriptRef.current.slice(-20).map((msg) => ({
      role: msg.role,
      text: msg.blocks
        .map((block) => (block.kind === "text" ? block.text : ""))
        .filter(Boolean)
        .join("\n"),
    }));
  }, []);

  const handlePatchMeta = useCallback(
    async (patch: Omit<LoomProjectMetaPatchInput, "serverId" | "agentId" | "projectId">) => {
      const next = await loomProjectsApi.patchProjectMeta(agentId, activeProjectId, patch);
      setProjectMeta(next);
      void loadProjects();
    },
    [activeProjectId, agentId, loadProjects],
  );

  const canvasProps: LoomCanvasHostProps = useMemo(
    () => ({
      agentId,
      projectId: activeProjectId,
      projectName: activeProject?.title ?? "当前主画布",
      locale: "zh-CN",
      backend,
      onSubmitAgentTask: handleSubmitAgentTask,
      onStageChatAttachments: handleStageChatAttachments,
      onStageCanvasObject: handleStageCanvasObject,
      readHostConversation,
      onOpenArtifact: handleOpenArtifact,
      onFilesMutated: () => {
        void loadProjects();
      },
    }),
    [
      activeProject?.title,
      activeProjectId,
      agentId,
      backend,
      handleOpenArtifact,
      handleStageCanvasObject,
      handleStageChatAttachments,
      handleSubmitAgentTask,
      loadProjects,
      readHostConversation,
    ],
  );

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        (item.goal ?? "").toLowerCase().includes(q),
    );
  }, [projects, query]);

  const totalCards = useMemo(
    () => projects.reduce((sum, p) => sum + (p.cardCount ?? 0), 0),
    [projects],
  );
  const totalDeliverables = useMemo(
    () => projects.reduce((sum, p) => sum + (p.deliverableCount ?? 0), 0),
    [projects],
  );

  const activeTab = useMemo(
    () => openTabs.find((tab) => tab.path === activeTabPath) ?? null,
    [activeTabPath, openTabs],
  );

  const isDark =
    typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  const editorTheme: "light" | "dark" = isDark ? "dark" : "light";

  if (view === "hub") {
    return (
      <div className="rk-loom-root flex h-full flex-col bg-sidebar/40">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-border/70 bg-background/95 px-3">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-foreground/[0.06] px-2.5 py-1 text-body-sm font-medium text-foreground">
              <Home className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
              <span>首页</span>
            </span>
          </div>
          <div className="flex items-center gap-1">
            <IconTooltip label="新建画布项目">
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="新建画布项目"
                onClick={() => void handleCreateProject()}
                className="text-muted-foreground hover:text-foreground"
              >
                <Plus className="size-4" strokeWidth={1.75} />
              </Button>
            </IconTooltip>
            <IconTooltip label="关闭面板">
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="关闭面板"
                onClick={onClose}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" strokeWidth={1.75} />
              </Button>
            </IconTooltip>
          </div>
        </div>

        <div className="rk-scroll flex-1 overflow-y-auto px-4 py-4">
          <div className="flex items-center gap-3">
            {activeGroup ? (
              <GroupAvatar members={activeGroup.members} size={42} />
            ) : active ? (
              <BotAvatar
                avatarSet={active.avatarSet}
                color={active.color}
                identity={active.id}
                size={42}
                status={active.status}
              />
            ) : null}
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <h2 className="truncate text-base font-semibold text-foreground">{displayName}</h2>
                <span className="truncate text-label text-muted-foreground">
                  {roleLabel} · {projects.length} 个项目
                </span>
              </div>
            </div>
          </div>

          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenLibrary}
              className="h-8 gap-1.5 rounded-lg bg-background px-3 text-body-sm font-normal shadow-2xs"
            >
              <FolderOpen className="size-3.5 text-muted-foreground" strokeWidth={1.8} />
              <span>资料库</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={onOpenSettings}
              className="h-8 gap-1.5 rounded-lg bg-background px-3 text-body-sm font-normal shadow-2xs"
            >
              <Settings className="size-3.5 text-muted-foreground" strokeWidth={1.8} />
              <span>助手设置</span>
            </Button>
            {!activeGroup ? (
              <Button
                variant="outline"
                size="sm"
                onClick={onOpenRoutines}
                className="h-8 gap-1.5 rounded-lg bg-background px-3 text-body-sm font-normal shadow-2xs"
              >
                <CalendarClock className="size-3.5 text-muted-foreground" strokeWidth={1.8} />
                <span>定时任务 ({routinesCount})</span>
              </Button>
            ) : null}
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-border/70 bg-background p-3 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
              <div className="text-label text-muted-foreground">项目总数</div>
              <div className="mt-1 text-xl font-semibold tabular-nums text-foreground">
                {projects.length}
              </div>
              <div className="mt-1 truncate text-[11px] text-muted-foreground">Loom 无限画布</div>
            </div>
            <div className="rounded-xl border border-border/70 bg-background p-3 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
              <div className="text-label text-muted-foreground">画布卡片</div>
              <div className="mt-1 text-xl font-semibold tabular-nums text-foreground">
                {totalCards}
              </div>
              <div className="mt-1 truncate text-[11px] text-muted-foreground">图文/PPT/网页/视频</div>
            </div>
            <div className="rounded-xl border border-border/70 bg-background p-3 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
              <div className="text-label text-muted-foreground">已定稿成果</div>
              <div className="mt-1 text-xl font-semibold tabular-nums text-foreground">
                {totalDeliverables}
              </div>
              <div className="mt-1 truncate text-[11px] text-muted-foreground">正式交付物</div>
            </div>
          </div>

          <div className="mt-5 flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <h3 className="text-body-sm font-semibold text-foreground">项目</h3>
              <span className="text-label tabular-nums text-muted-foreground">
                {filteredProjects.length}
              </span>
            </div>
            <div className="flex min-w-0 items-center gap-1.5">
              <div className="flex h-8 w-36 items-center gap-1.5 rounded-lg border border-border/70 bg-background px-2 text-muted-foreground focus-within:border-ring">
                <Search className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索项目..."
                  className="min-w-0 flex-1 bg-transparent text-label text-foreground placeholder:text-muted-foreground/80 outline-none"
                />
              </div>
              <Button
                size="sm"
                onClick={() => void handleCreateProject()}
                className="h-8 shrink-0 gap-1 rounded-lg px-2.5 text-label font-medium"
              >
                <Plus className="size-3.5" strokeWidth={2} />
                <span>新建项目</span>
              </Button>
            </div>
          </div>

          <div className="mt-3 flex flex-col gap-3">
            {loadingProjects && projects.length === 0 ? (
              <div className="rounded-xl border border-border/60 bg-background p-6 text-center text-label text-muted-foreground">
                正在加载 Loom 项目…
              </div>
            ) : null}
            {filteredProjects.map((project) => {
              const isActive = project.id === activeProjectId;
              const isRenaming = renamingId === project.id;
              return (
                <div
                  key={project.id}
                  className="group overflow-hidden rounded-2xl border border-border/70 bg-background text-start shadow-[0_1px_3px_rgba(0,0,0,0.02)] transition-all hover:border-border hover:shadow-[0_4px_14px_rgba(0,0,0,0.04)]"
                >
                  <button
                    type="button"
                    onClick={() => void handleOpenProject(project.id)}
                    className="block w-full text-start"
                  >
                    <div className="relative flex h-28 items-center justify-center overflow-hidden bg-gradient-to-br from-slate-100/90 via-zinc-50 to-stone-100/80 dark:from-zinc-900 dark:via-zinc-900/80 dark:to-zinc-800/60">
                      <div className="flex items-center gap-3 opacity-85 transition-transform duration-200 group-hover:scale-[1.02]">
                        <div className="h-14 w-20 rounded-xl border border-border/60 bg-background p-2 shadow-xs">
                          <div className="h-2.5 w-10 rounded-full bg-blue-500/25" />
                          <div className="mt-2 h-1.5 w-14 rounded-full bg-foreground/10" />
                          <div className="mt-1.5 h-1.5 w-11 rounded-full bg-foreground/10" />
                        </div>
                        <div className="h-px w-4 bg-border" />
                        <div className="h-12 w-16 rounded-xl border border-border/60 bg-background p-2 shadow-xs">
                          <div className="h-2 w-8 rounded-full bg-foreground/15" />
                          <div className="mt-2 h-1.5 w-10 rounded-full bg-foreground/10" />
                        </div>
                      </div>
                    </div>
                  </button>
                  <div className="px-3.5 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      {isRenaming ? (
                        <input
                          type="text"
                          value={renameDraft}
                          autoFocus
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => void handleCommitRename(project.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void handleCommitRename(project.id);
                            if (e.key === "Escape") setRenamingId(null);
                          }}
                          className="min-w-0 flex-1 rounded border border-ring bg-background px-1.5 py-0.5 text-body-sm text-foreground outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleOpenProject(project.id)}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-start"
                        >
                          <span className="truncate text-body-sm font-semibold text-foreground">
                            {project.title}
                          </span>
                          {isActive ? (
                            <span
                              aria-hidden="true"
                              className="size-1.5 shrink-0 rounded-full bg-emerald-500"
                            />
                          ) : null}
                        </button>
                      )}
                      <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          title="重命名项目"
                          onClick={() => {
                            setRenamingId(project.id);
                            setRenameDraft(project.title);
                          }}
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                        {projects.length > 1 ? (
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            title="删除项目"
                            onClick={() => void handleDeleteProject(project)}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-label text-muted-foreground">
                      <span className="truncate">
                        {project.cardCount} 张卡片
                        {project.deliverableCount ? ` · ${project.deliverableCount} 定稿` : ""}
                        {project.goal ? ` · ${project.goal}` : ""}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {formatRelativeTime(project.updatedAt)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rk-loom-root">
      {/* Top Workspace Sub-Tab Bar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-background/95 px-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          <button
            type="button"
            onClick={() => {
              setActiveTabPath(null);
              setView("hub");
              void loadProjects();
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-body-sm text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
            title="返回项目首页"
          >
            <Home className="size-3.5" strokeWidth={1.8} />
            <span>首页</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTabPath(null)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-body-sm font-medium transition-colors ${
              activeTabPath === null
                ? "bg-foreground/[0.08] text-foreground"
                : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground"
            }`}
          >
            <Layers className="size-3.5" />
            <span className="max-w-[140px] truncate">{activeProject?.title ?? "当前主画布"}</span>
          </button>

          {openTabs.map((tab) => {
            const isSelected = activeTabPath === tab.path;
            return (
              <div
                key={tab.path}
                className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-label transition-colors ${
                  isSelected
                    ? "bg-foreground/[0.08] font-medium text-foreground"
                    : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveTabPath(tab.path)}
                  className="inline-flex items-center gap-1"
                  title={tab.path}
                >
                  {tabIcon(tab.kind)}
                  <span className="max-w-[120px] truncate">{tab.name}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCloseTab(tab.path)}
                  aria-label={`关闭 ${tab.name}`}
                  className="rounded p-0.5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <IconTooltip label="项目文件与个人素材">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="项目文件与个人素材"
              onClick={() => window.dispatchEvent(new CustomEvent("loom:toggle-project-assets"))}
              className="text-muted-foreground hover:text-foreground"
            >
              <FolderOpen className="size-3.5" />
            </Button>
          </IconTooltip>
          <IconTooltip label="项目档案">
            <Button
              variant={drawerOpen ? "secondary" : "ghost"}
              size="icon-xs"
              aria-label="项目档案"
              onClick={() => setDrawerOpen((prev) => !prev)}
              className="text-muted-foreground hover:text-foreground"
            >
              <ClipboardList className="size-3.5" />
            </Button>
          </IconTooltip>
          <IconTooltip label="关闭面板">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="关闭面板"
              onClick={onClose}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" />
            </Button>
          </IconTooltip>
        </div>
      </div>

      {/* Persistent Canvas Stage (kept mounted when viewing a detail sub-tab) */}
      <div className="rk-loom-canvas-host" hidden={activeTab !== null}>
        <LoomCanvasHost {...canvasProps} />
      </div>

      {/* Detail Workspace Stage for the active file sub-tab */}
      {activeTab ? (
        <div className="rk-loom-detail-pane">
          {activeTab.kind === "document" ? (
            <LoomDocumentDetailWorkspace
              agentId={agentId}
              filePath={activeTab.path}
              fileName={activeTab.name}
              initialMarkdown={activeTab.content}
              locale="zh-CN"
              allowExternalOpen={false}
              rawMode={Boolean(rawModeByPath[activeTab.path])}
              onRawModeChange={(raw) =>
                setRawModeByPath((prev) => ({ ...prev, [activeTab.path]: raw }))
              }
              fileSyncPort={ports.fileSyncPort}
              onOpenExternally={() =>
                window.open(buildLoomFileUrl(agentId, activeTab.path), "_blank", "noopener,noreferrer")
              }
              onStageText={handleStageText}
              onSaved={() => void loadProjects()}
              toast={toastAdapter}
            />
          ) : activeTab.kind === "reasoning" ? (
            <LoomReasoningDetailWorkspace
              agentId={agentId}
              filePath={activeTab.path}
              initialRawContent={activeTab.content}
              locale="zh-CN"
              fileSyncPort={ports.reasoningPort}
              onStageText={handleStageText}
              onSaved={() => void loadProjects()}
              toast={toastAdapter}
            />
          ) : activeTab.kind === "presentation" ? (
            <LoomPresentationDetailWorkspace
              agentId={agentId}
              filePath={activeTab.path}
              fileName={activeTab.name}
              initialHtml={activeTab.content}
              theme={editorTheme}
              locale="zh-CN"
              allowExternalOpen={false}
              rawMode={Boolean(rawModeByPath[activeTab.path])}
              onRawModeChange={(raw) =>
                setRawModeByPath((prev) => ({ ...prev, [activeTab.path]: raw }))
              }
              presentationPort={ports.presentationPort}
              onOpenExternally={() =>
                window.open(buildLoomFileUrl(agentId, activeTab.path), "_blank", "noopener,noreferrer")
              }
              onStageText={handleStageText}
              onSendPagePrompt={async (prompt) => {
                await onSendMessage(prompt);
              }}
              onSaved={() => void loadProjects()}
              toast={toastAdapter}
            />
          ) : activeTab.kind === "webpage" ? (
            <LoomWebDetailWorkspace
              agentId={agentId}
              filePath={activeTab.path}
              fileName={activeTab.name}
              initialHtml={activeTab.content}
              theme={editorTheme}
              locale="zh-CN"
              allowExternalOpen={false}
              rawMode={Boolean(rawModeByPath[activeTab.path])}
              onRawModeChange={(raw) =>
                setRawModeByPath((prev) => ({ ...prev, [activeTab.path]: raw }))
              }
              fileSyncPort={ports.fileSyncPort}
              onOpenExternally={() =>
                window.open(buildLoomFileUrl(agentId, activeTab.path), "_blank", "noopener,noreferrer")
              }
              onStageText={handleStageText}
              onSendPagePrompt={async (prompt) => {
                await onSendMessage(prompt);
              }}
              onSaved={() => void loadProjects()}
              toast={toastAdapter}
            />
          ) : activeTab.kind === "storyboard" ? (
            <LoomStoryboardDetailWorkspace
              agentId={agentId}
              projectId={activeProjectId}
              filePath={activeTab.path}
              fileName={activeTab.name}
              initialRawContent={activeTab.content}
              locale="zh-CN"
              allowExternalOpen={false}
              rawMode={Boolean(rawModeByPath[activeTab.path])}
              onRawModeChange={(raw) =>
                setRawModeByPath((prev) => ({ ...prev, [activeTab.path]: raw }))
              }
              fileSyncPort={ports.fileSyncPort}
              onOpenExternally={() =>
                window.open(buildLoomFileUrl(agentId, activeTab.path), "_blank", "noopener,noreferrer")
              }
              onBackToCanvas={() => setActiveTabPath(null)}
              onStageText={handleStageText}
              onSaved={() => void loadProjects()}
              toast={toastAdapter}
            />
          ) : activeTab.kind === "video" ? (
            <LoomVideoDetailWorkspace
              agentId={agentId}
              projectId={activeProjectId}
              filePath={activeTab.path}
              fileName={activeTab.name}
              theme={editorTheme}
              locale="zh-CN"
              allowExternalOpen={false}
              rawMode={Boolean(rawModeByPath[activeTab.path])}
              onRawModeChange={(raw) =>
                setRawModeByPath((prev) => ({ ...prev, [activeTab.path]: raw }))
              }
              videoPort={ports.videoPort}
              onOpenExternally={() =>
                window.open(buildLoomFileUrl(agentId, activeTab.path), "_blank", "noopener,noreferrer")
              }
              onBackToCanvas={() => setActiveTabPath(null)}
              onSaved={() => void loadProjects()}
              toast={toastAdapter}
            />
          ) : activeTab.kind === "table" ? (
            <LoomTableDetailWorkspace
              agentId={agentId}
              filePath={activeTab.path}
              fileName={activeTab.name}
              mimeType={activeTab.mimeType}
              initialContent={activeTab.content}
              initialTableData={activeTab.tableData}
              locale="zh-CN"
              fileSyncPort={ports.fileSyncPort}
              onStageText={handleStageText}
              toast={toastAdapter}
            />
          ) : activeTab.kind === "image" ? (
            <div className="flex flex-1 items-center justify-center overflow-auto bg-muted/30 p-6">
              <img
                src={buildLoomFileUrl(agentId, activeTab.path)}
                alt={activeTab.name}
                className="max-h-full max-w-full rounded-lg border border-border object-contain shadow-sm"
              />
            </div>
          ) : (
            <pre className="rk-scroll flex-1 overflow-auto p-4 font-mono text-xs text-foreground">
              {activeTab.content}
            </pre>
          )}
          {rawModeByPath[activeTab.path] &&
          activeTab.kind !== "video" &&
          activeTab.kind !== "table" &&
          activeTab.kind !== "image" ? (
            <pre className="rk-scroll flex-1 overflow-auto border-t border-border bg-muted/20 p-4 font-mono text-xs text-foreground">
              {activeTab.content}
            </pre>
          ) : null}
        </div>
      ) : null}

      {/* Project Archive Drawer */}
      {drawerOpen && projectMeta ? (
        <LoomProjectArchiveDrawer
          open={drawerOpen}
          projectTitle={activeProject?.title ?? "当前主画布"}
          meta={projectMeta}
          onClose={() => setDrawerOpen(false)}
          onPatchMeta={handlePatchMeta}
          onLocateCard={(cardId) => {
            setActiveTabPath(null);
            setDrawerOpen(false);
            window.dispatchEvent(new CustomEvent("loom:locate-canvas-card", { detail: { cardId } }));
          }}
        />
      ) : null}
    </div>
  );
}
