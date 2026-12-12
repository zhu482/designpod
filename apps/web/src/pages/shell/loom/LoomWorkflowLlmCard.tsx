import { Handle, Position } from "@designpod/canvas-workbench";
import type { LoomPersonalAsset } from "@designpod/canvas-contracts/ipc";
import type { LoomWorkflowNode, LoomWorkflowStepRun } from "@designpod/canvas-contracts/workflow-graph";
import type { ConnectedModelChoice } from "@designpod/core";
import { BotAvatar, ListSearchInput, toast } from "@designpod/ui-web";
import {
  Bot,
  Check,
  ChevronDown,
  Copy,
  FileText,
  FolderOpen,
  LoaderCircle,
  Lock,
  Play,
  Plus,
  RefreshCw as RotateCw,
  Search,
  Sparkles,
  Trash2,
  LockOpen as Unlock,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ModelMarkIcon } from "../../../components/models/ModelMarkIcon";
import { loomPersonalAssetsApi } from "../../../lib/loom/loom-api-client";
import { LoomWorkflowModelPopover, resolveWorkflowModelDisplay } from "./LoomWorkflowModelPopover";
import type { LoomWorkflowBotOption } from "./LoomWorkflowNodeCard";

type LlmOverlayKind = "agent" | "model" | "skills-drawer" | "refs-drawer" | null;

export interface InstalledSkillOption {
  readonly name: string;
  readonly description?: string | null | undefined;
  readonly source?: string | null | undefined;
}

export interface LoomWorkflowLlmCardProps {
  node: LoomWorkflowNode;
  allNodes?: readonly LoomWorkflowNode[];
  bots?: readonly LoomWorkflowBotOption[];
  connectedModels?: readonly ConnectedModelChoice[];
  installedSkills?: readonly InstalledSkillOption[];
  stepRun?: LoomWorkflowStepRun | undefined;
  selected: boolean;
  hasUpstreamInput: boolean;
  personalAssets: readonly LoomPersonalAsset[];
  isRunningWorkflow: boolean;
  onUpdateNode: (patch: {
    title?: string;
    subtitle?: string;
    config?: Record<string, unknown>;
  }) => void;
  onDeleteNode: () => void;
  onRunWorkflow: (triggerInput?: string) => void;
  onRerunStep: () => void;
  onUploadAssets?: ((files: File[]) => Promise<void>) | undefined;
  statusBadge?: ReactNode;
}

export function LoomWorkflowLlmCard({
  node,
  allNodes = [],
  bots = [],
  connectedModels = [],
  installedSkills = [],
  stepRun,
  selected,
  hasUpstreamInput,
  personalAssets,
  isRunningWorkflow,
  onUpdateNode,
  onDeleteNode,
  onRunWorkflow,
  onRerunStep,
  onUploadAssets,
  statusBadge,
}: LoomWorkflowLlmCardProps) {
  const { t } = useLingui();
  const cardRootRef = useRef<HTMLDivElement | null>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const mountedSkills = useMemo(
    () =>
      Array.isArray(node.config.skills)
        ? (node.config.skills as unknown[]).filter((x): x is string => typeof x === "string")
        : [],
    [node.config.skills],
  );
  const assetIds = useMemo(
    () =>
      Array.isArray(node.config.assetIds)
        ? (node.config.assetIds as unknown[]).filter((x): x is string => typeof x === "string")
        : [],
    [node.config.assetIds],
  );

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [lockedView, setLockedView] = useState(false);
  const [extrasOpen, setExtrasOpen] = useState(
    () => mountedSkills.length > 0 || assetIds.length > 0,
  );
  const [openOverlay, setOpenOverlay] = useState<LlmOverlayKind>(null);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [copiedOutput, setCopiedOutput] = useState(false);

  const [agentSearch, setAgentSearch] = useState("");
  const [skillInput, setSkillInput] = useState("");
  const [refSearch, setRefSearch] = useState("");
  const [refFilter, setRefFilter] = useState<"all" | "image" | "file">("all");
  const [uploadingAssets, setUploadingAssets] = useState(false);

  useEffect(() => {
    setTitleDraft(node.title);
  }, [node.title]);

  useEffect(() => {
    if (mountedSkills.length > 0 || assetIds.length > 0) {
      setExtrasOpen(true);
    }
  }, [mountedSkills.length, assetIds.length]);

  useEffect(() => {
    if (!openOverlay && !mentionOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (cardRootRef.current && !cardRootRef.current.contains(e.target as Node)) {
        setOpenOverlay(null);
        setMentionOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [openOverlay, mentionOpen]);

  const stopCanvasInteraction = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== node.title) {
      onUpdateNode({ title: trimmed });
    } else {
      setTitleDraft(node.title);
    }
  };

  const executionMode = node.config.executionMode === "agent" ? "agent" : "model";
  const activeAgentId = typeof node.config.agentId === "string" ? node.config.agentId : "";
  const activeBot = bots.find((b) => b.id === activeAgentId);
  const activeAgentLabel =
    executionMode === "model" ? t`Model only` : activeBot?.name || t`Default Assistant`;

  const activeModel = typeof node.config.model === "string" ? node.config.model.trim() : "";
  const modelDisplay = useMemo(
    () => resolveWorkflowModelDisplay(connectedModels, activeModel),
    [connectedModels, activeModel],
  );
  const activeModelDisplay = modelDisplay.label || t`Default chat model`;

  const promptValue = typeof node.config.prompt === "string" ? node.config.prompt : "";

  const refNodes = useMemo(
    () => allNodes.filter((n) => n.id !== node.id && n.kind !== "note"),
    [allNodes, node.id],
  );

  const filteredBots = useMemo(() => {
    const q = agentSearch.trim().toLowerCase();
    if (!q) return bots;
    return bots.filter(
      (b) => b.name.toLowerCase().includes(q) || (b.model || "").toLowerCase().includes(q),
    );
  }, [bots, agentSearch]);

  const filteredInstalledSkills = useMemo(() => {
    const q = skillInput.trim().toLowerCase();
    if (!q) return installedSkills;
    return installedSkills.filter(
      (s) => s.name.toLowerCase().includes(q) || (s.description || "").toLowerCase().includes(q),
    );
  }, [installedSkills, skillInput]);

  const selectedAssets = useMemo(
    () =>
      assetIds
        .map((id) => personalAssets.find((a) => a.id === id))
        .filter((a): a is LoomPersonalAsset => Boolean(a)),
    [assetIds, personalAssets],
  );

  const filteredAssets = useMemo(() => {
    const q = refSearch.trim().toLowerCase();
    return personalAssets.filter((a) => {
      if (refFilter === "image" && a.kind !== "image") return false;
      if (refFilter === "file" && a.kind === "image") return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        (a.description || "").toLowerCase().includes(q) ||
        a.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [personalAssets, refSearch, refFilter]);

  const handleCardFilesUpload = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0 || !onUploadAssets) return;
    setUploadingAssets(true);
    try {
      await onUploadAssets(files);
    } finally {
      setUploadingAssets(false);
    }
  };

  const handleInsertMention = (refNodeTitle: string) => {
    const base = promptValue.endsWith("@") ? promptValue.slice(0, -1) : promptValue;
    const sep = base.length > 0 && !base.endsWith(" ") && !base.endsWith("\n") ? " " : "";
    onUpdateNode({
      config: {
        ...node.config,
        prompt: `${base}${sep}@${refNodeTitle} `,
      },
    });
    setMentionOpen(false);
    setTimeout(() => promptRef.current?.focus(), 0);
  };

  const handleToggleSkill = (skillName: string) => {
    if (lockedView) return;
    const trimmed = skillName.trim();
    if (!trimmed) return;
    const exists = mountedSkills.includes(trimmed);
    const next = exists ? mountedSkills.filter((s) => s !== trimmed) : [...mountedSkills, trimmed];
    onUpdateNode({ config: { ...node.config, skills: next } });
  };

  const handleAddCustomSkill = (rawSkill: string) => {
    if (lockedView) return;
    const trimmed = rawSkill.trim();
    if (!trimmed) return;
    if (!mountedSkills.includes(trimmed)) {
      onUpdateNode({
        config: { ...node.config, skills: [...mountedSkills, trimmed] },
      });
    }
    setSkillInput("");
  };

  const handleToggleAsset = (assetId: string) => {
    if (lockedView) return;
    const exists = assetIds.includes(assetId);
    const next = exists ? assetIds.filter((id) => id !== assetId) : [...assetIds, assetId];
    onUpdateNode({
      config: { ...node.config, assetIds: next },
    });
  };

  const subtitleLabel =
    node.subtitle && node.subtitle !== "AI 执行" ? node.subtitle : t`Canvas · Native Text Card`;

  const extrasCount = mountedSkills.length + assetIds.length;
  const trimmedSkillQuery = skillInput.trim();
  const hasExactSkillMatch =
    trimmedSkillQuery.length > 0 &&
    (installedSkills.some((s) => s.name === trimmedSkillQuery) ||
      mountedSkills.includes(trimmedSkillQuery));

  const cardRingClass = selected
    ? "border-foreground ring-[3px] ring-foreground/10 shadow-[0_14px_34px_rgba(20,21,24,0.10)]"
    : "border-border shadow-[0_10px_28px_rgba(20,21,24,0.08)] hover:border-foreground/25";

  return (
    <div
      ref={cardRootRef}
      data-wf-drawer-open={openOverlay !== null || mentionOpen ? "true" : undefined}
      style={{ width: 384 }}
      className="group/wfnode relative flex flex-col gap-2 select-none"
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        aria-hidden="true"
        tabIndex={-1}
        style={{ display: "none" }}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleCardFilesUpload(e.target.files);
            e.target.value = "";
          }
        }}
      />
      {/* Floating Node Action Toolbar Above Card (Absolute Overlay) */}
      {selected && (
        <div
          role="toolbar"
          aria-label={t`Node actions`}
          onMouseDown={stopCanvasInteraction}
          className="nodrag absolute bottom-[calc(100%+10px)] left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-border bg-card/95 px-2 py-1 shadow-lg backdrop-blur-xl"
        >
          <button
            type="button"
            title={lockedView ? t`Unlock card editing` : t`Lock card`}
            aria-label={lockedView ? t`Unlock card editing` : t`Lock card`}
            onClick={() =>
              setLockedView((v) => {
                const next = !v;
                if (next) {
                  setOpenOverlay(null);
                  setMentionOpen(false);
                }
                return next;
              })
            }
            className={`flex size-7 items-center justify-center rounded-full transition-colors duration-120 ${
              lockedView
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            {lockedView ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
          </button>
          <div className="mx-0.5 h-3.5 w-px bg-border" />
          <button
            type="button"
            title={t`Delete node`}
            aria-label={t`Delete node`}
            onClick={(e) => {
              e.stopPropagation();
              onDeleteNode();
            }}
            className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-destructive/15 hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      )}

      {/* Outside Eyebrow Header (Matches ai.html) */}
      <div className="flex cursor-grab items-center justify-between gap-2 px-1 active:cursor-grabbing">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-body font-medium leading-[20px] tracking-[-0.07px] text-foreground">
            <Bot className="size-3.5 shrink-0 text-muted-foreground" />
            {editingTitle ? (
              <input
                type="text"
                autoFocus
                value={titleDraft}
                onMouseDown={stopCanvasInteraction}
                onClick={stopCanvasInteraction}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitTitle();
                  if (e.key === "Escape") {
                    setTitleDraft(node.title);
                    setEditingTitle(false);
                  }
                }}
                className="nodrag w-28 rounded-md border border-input bg-card px-1.5 py-0.5 text-body-sm font-medium text-foreground outline-none"
              />
            ) : (
              <button
                type="button"
                onMouseDown={stopCanvasInteraction}
                onDoubleClick={() => {
                  if (!lockedView) setEditingTitle(true);
                }}
                className="truncate text-left hover:text-foreground"
                title={t`Double-click to rename`}
              >
                {node.title}
              </button>
            )}
          </span>
          <span className="truncate rounded-full border border-border bg-card/90 px-3 py-1 text-label font-medium leading-[16px] tracking-[0.1px] text-muted-foreground">
            {subtitleLabel}
          </span>
        </div>

        <div className="nodrag flex shrink-0 items-center gap-1">{statusBadge}</div>
      </div>

      {/* Outer Card Shell */}
      <article
        className={`relative flex flex-col gap-2 rounded-[24px] border bg-card p-2 transition-all duration-150 ${cardRingClass}`}
      >
        {/* Left Input Port (•) Outside Card */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-full top-1/2 h-px w-3 -translate-y-1/2 bg-border"
        />
        <Handle
          type="target"
          position={Position.Left}
          style={{
            right: "calc(100% + 12px)",
            left: "auto",
            top: "50%",
            transform: "translateY(-50%)",
            width: 28,
            height: 28,
          }}
          className="!flex !items-center !justify-center !rounded-full !border !border-border !bg-card !shadow-md"
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none size-2 rounded-full ${
              hasUpstreamInput ? "bg-success" : "bg-muted-foreground"
            }`}
          />
        </Handle>

        {/* Right Output Port (+) Outside Card */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-full top-1/2 h-px w-3 -translate-y-1/2 bg-border"
        />
        <Handle
          type="source"
          position={Position.Right}
          style={{
            left: "calc(100% + 12px)",
            right: "auto",
            top: "50%",
            transform: "translateY(-50%)",
            width: 28,
            height: 28,
          }}
          className="!flex !items-center !justify-center !rounded-full !border !border-border !bg-card !text-muted-foreground !shadow-md transition-colors hover:!border-foreground hover:!text-foreground"
        >
          <Plus className="pointer-events-none size-3.5" />
        </Handle>

        {/* Bottom-Right Corner Accent */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1 -right-1 size-4 rounded-br-[22px] border-b-2 border-r-2 border-foreground/65 opacity-0 transition-opacity duration-150 group-hover/wfnode:opacity-100"
        />

        {/* SECTION 1: Prompt & Selector Bar */}
        <section
          onMouseDown={stopCanvasInteraction}
          className={`nodrag relative flex flex-col gap-3 rounded-[16px] border border-border/80 bg-background p-3 ${
            openOverlay === "agent" || openOverlay === "model" || mentionOpen ? "z-30" : ""
          }`}
        >
          <div className="relative">
            <textarea
              ref={promptRef}
              rows={4}
              disabled={lockedView}
              aria-label={t`Prompt input`}
              value={promptValue}
              onChange={(e) => {
                const nextVal = e.target.value;
                onUpdateNode({ config: { ...node.config, prompt: nextVal } });
                if (!lockedView && nextVal.endsWith("@") && refNodes.length > 0) {
                  setOpenOverlay(null);
                  setMentionOpen(true);
                } else if (mentionOpen && !nextVal.endsWith("@")) {
                  setMentionOpen(false);
                }
              }}
              placeholder={t`Tell the assistant what to do; type @ to reference another card's output...`}
              className="w-full resize-none bg-transparent text-body leading-[1.6] text-foreground placeholder:text-faint-foreground focus:outline-none disabled:cursor-not-allowed disabled:opacity-75"
            />

            {mentionOpen && refNodes.length > 0 && (
              <div
                role="menu"
                aria-label={t`Reference another card`}
                onMouseDown={stopCanvasInteraction}
                className="nodrag absolute left-0 top-[calc(100%+4px)] z-[var(--z-popover,50)] w-64 rounded-lg border border-foreground/10 bg-popover p-1 shadow-md"
              >
                <div className="px-2.5 py-1 text-caption font-medium text-faint-foreground">
                  {t`Reference upstream or linked card output`}
                </div>
                <div className="flex max-h-44 flex-col gap-0.5 overflow-y-auto">
                  {refNodes.map((refNode) => (
                    <button
                      key={refNode.id}
                      type="button"
                      onClick={() => handleInsertMention(refNode.title)}
                      className="flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-body-sm text-foreground transition-colors hover:bg-muted"
                    >
                      <span className="truncate font-medium">@{refNode.title}</span>
                      <span className="ml-2 shrink-0 text-caption text-faint-foreground">
                        {refNode.kind}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Bottom Controls Row: Agent + Model + Skills/Knowledge Toggle */}
          <div className="relative flex items-center justify-between gap-2 pt-1">
            <div className="flex min-w-0 items-center gap-1.5">
              {/* Agent Picker Trigger */}
              <button
                type="button"
                disabled={lockedView}
                aria-expanded={openOverlay === "agent"}
                onClick={() => {
                  if (lockedView) return;
                  setMentionOpen(false);
                  setOpenOverlay((v) => (v === "agent" ? null : "agent"));
                }}
                className="inline-flex h-7 max-w-[132px] items-center gap-1.5 rounded-full border border-border bg-card px-2 text-label font-medium text-foreground shadow-[0_1px_2px_rgba(20,21,24,0.03)] transition-colors duration-120 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-75"
              >
                {executionMode === "agent" && activeBot ? (
                  <BotAvatar
                    avatarSet={activeBot.avatarSet}
                    color={activeBot.color ?? "sky"}
                    identity={activeBot.id}
                    size={18}
                  />
                ) : (
                  <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-[#C7BEDB]/50 text-foreground">
                    {executionMode === "model" ? (
                      <Sparkles className="size-2.5" />
                    ) : (
                      <Bot className="size-2.5" />
                    )}
                  </span>
                )}
                <span className="truncate">{activeAgentLabel}</span>
                <ChevronDown className="size-3 shrink-0 text-faint-foreground" />
              </button>

              {/* Model Picker Trigger */}
              <button
                type="button"
                disabled={lockedView}
                aria-expanded={openOverlay === "model"}
                onClick={() => {
                  if (lockedView) return;
                  setMentionOpen(false);
                  setOpenOverlay((v) => (v === "model" ? null : "model"));
                }}
                className="inline-flex h-7 max-w-[132px] items-center gap-1.5 rounded-full border border-border bg-card px-2 text-label font-medium text-foreground shadow-[0_1px_2px_rgba(20,21,24,0.03)] transition-colors duration-120 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-75"
              >
                {modelDisplay.mark ? (
                  <ModelMarkIcon mark={modelDisplay.mark} className="size-3.5 shrink-0" />
                ) : (
                  <Zap className="size-3 shrink-0 text-muted-foreground" />
                )}
                <span className="truncate">{activeModelDisplay}</span>
                <ChevronDown className="size-3 shrink-0 text-faint-foreground" />
              </button>
            </div>

            {/* Skills / Knowledge Toggle */}
            <button
              type="button"
              aria-pressed={extrasOpen}
              onClick={() =>
                setExtrasOpen((v) => {
                  const next = !v;
                  if (!next && (openOverlay === "skills-drawer" || openOverlay === "refs-drawer")) {
                    setOpenOverlay(null);
                  }
                  return next;
                })
              }
              className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-label font-medium transition-colors duration-120 ${
                extrasOpen
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              <span>{t`Skills / Knowledge`}</span>
              {extrasCount > 0 && (
                <span className="rounded-full bg-primary px-1.5 py-px font-mono text-caption text-primary-foreground">
                  {extrasCount}
                </span>
              )}
            </button>

            {/* Popover A: Assistant Picker */}
            {openOverlay === "agent" && (
              <div
                role="menu"
                aria-label={t`Select assistant`}
                onMouseDown={stopCanvasInteraction}
                className="nodrag absolute bottom-[calc(100%+8px)] left-0 z-[var(--z-popover,50)] flex w-80 flex-col gap-2 rounded-[16px] border border-border bg-popover p-2.5 shadow-[0_16px_40px_rgba(20,21,24,0.14)]"
              >
                <ListSearchInput
                  query={agentSearch}
                  setQuery={setAgentSearch}
                  label={t`Search assistants`}
                  placeholder={t`Search assistants`}
                  shape="default"
                  size="sm"
                  surface="muted"
                />

                <div className="flex flex-col gap-1">
                  <span className="px-1 text-caption font-medium text-faint-foreground">
                    {t`Execution Mode`}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateNode({
                        config: { ...node.config, executionMode: "model" },
                      });
                      setOpenOverlay(null);
                    }}
                    className={`flex w-full items-center justify-between rounded-[12px] px-2.5 py-2 text-left transition-colors hover:bg-muted ${
                      executionMode === "model" ? "bg-muted" : ""
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span className="flex size-7 items-center justify-center rounded-[10px] bg-muted text-muted-foreground">
                        <Sparkles className="size-3.5" />
                      </span>
                      <span className="flex flex-col">
                        <span className="text-body-sm font-medium text-foreground">
                          {t`Model only (lightweight & fast)`}
                        </span>
                        <span className="text-caption text-muted-foreground">
                          {t`No tools · Fast & cost-effective`}
                        </span>
                      </span>
                    </span>
                    {executionMode === "model" && <Check className="size-3.5 text-foreground" />}
                  </button>
                </div>

                <div className="flex max-h-52 flex-col gap-1 overflow-y-auto">
                  <span className="px-1 text-caption font-medium text-faint-foreground">
                    {t`Specific assistant (tools & memory enabled)`}
                  </span>
                  {filteredBots.length > 0 ? (
                    filteredBots.map((bot) => {
                      const isPicked = executionMode === "agent" && activeAgentId === bot.id;
                      return (
                        <button
                          key={bot.id}
                          type="button"
                          onClick={() => {
                            onUpdateNode({
                              config: {
                                ...node.config,
                                executionMode: "agent",
                                agentId: bot.id,
                              },
                            });
                            setOpenOverlay(null);
                          }}
                          className={`flex w-full items-center justify-between rounded-[12px] px-2.5 py-2 text-left transition-colors hover:bg-muted ${
                            isPicked ? "bg-muted" : ""
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <span className="shrink-0">
                              <BotAvatar
                                avatarSet={bot.avatarSet}
                                color={bot.color ?? "sky"}
                                identity={bot.id}
                                size={28}
                              />
                            </span>
                            <span className="flex min-w-0 flex-col">
                              <span className="truncate text-body-sm font-medium text-foreground">
                                {bot.name}
                              </span>
                              <span className="truncate text-caption text-muted-foreground">
                                {bot.model || t`Default workspace model`}
                              </span>
                            </span>
                          </span>
                          {isPicked && <Check className="size-3.5 shrink-0 text-foreground" />}
                        </button>
                      );
                    })
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateNode({
                          config: {
                            ...node.config,
                            executionMode: "agent",
                            agentId: "",
                          },
                        });
                        setOpenOverlay(null);
                      }}
                      className={`flex w-full items-center justify-between rounded-[12px] px-2.5 py-2 text-left transition-colors hover:bg-muted ${
                        executionMode === "agent" && !activeAgentId ? "bg-muted" : ""
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <span className="flex size-7 items-center justify-center rounded-full bg-[#C7BEDB] text-foreground">
                          <Bot className="size-3.5" />
                        </span>
                        <span className="flex flex-col">
                          <span className="text-body-sm font-medium text-foreground">
                            {t`Default Assistant`}
                          </span>
                          <span className="text-caption text-muted-foreground">
                            {t`Automatically use the current workspace assistant`}
                          </span>
                        </span>
                      </span>
                      {executionMode === "agent" && !activeAgentId && (
                        <Check className="size-3.5 text-foreground" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Popover B: Connected Model Picker (Aligned with ChatModelPicker) */}
            {openOverlay === "model" && (
              <div className="absolute left-0 top-[calc(100%+8px)] z-50">
                <LoomWorkflowModelPopover
                  connectedModels={connectedModels}
                  value={activeModel}
                  onSelect={(key) => {
                    onUpdateNode({ config: { ...node.config, model: key } });
                    setOpenOverlay(null);
                  }}
                />
              </div>
            )}
          </div>
        </section>

        {/* SECTION 2 & 3: Expanded Skills & Reference Materials */}
        {extrasOpen && (
          <div onMouseDown={stopCanvasInteraction} className="nodrag flex flex-col gap-2">
            {/* Skills Subcard */}
            <section className="flex flex-col gap-2 rounded-[16px] border border-border/80 bg-background p-3">
              <div className="flex items-center justify-between">
                <h3 className="text-body font-semibold text-foreground">{t`Skills`}</h3>
                <button
                  type="button"
                  disabled={lockedView}
                  onClick={() =>
                    setOpenOverlay((v) => (v === "skills-drawer" ? null : "skills-drawer"))
                  }
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-label font-medium transition-colors ${
                    openOverlay === "skills-drawer"
                      ? "border-foreground bg-primary text-primary-foreground"
                      : "border-border bg-card text-foreground hover:border-foreground/30"
                  } disabled:opacity-60`}
                >
                  <Plus className="size-3.5" />
                  <span>{t`Add Skill`}</span>
                </button>
              </div>
              {mountedSkills.length === 0 ? (
                <div className="rounded-[12px] border border-dashed border-foreground/25 px-3 py-3 text-center">
                  <p className="text-label text-muted-foreground">
                    {t`If none selected, runs with the assistant's default capabilities`}
                  </p>
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {mountedSkills.map((skill) => (
                    <span
                      key={skill}
                      className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-label font-medium text-foreground"
                    >
                      <span>{skill}</span>
                      {!lockedView && (
                        <button
                          type="button"
                          aria-label={t`Remove skill ${skill}`}
                          onClick={() => handleToggleSkill(skill)}
                          className="text-faint-foreground hover:text-foreground"
                        >
                          <X className="size-3" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </section>

            {/* Reference Materials Subcard */}
            <section className="flex flex-col gap-2 rounded-[16px] border border-border/80 bg-background p-3">
              <div className="flex items-center justify-between">
                <h3 className="text-body font-semibold text-foreground">{t`References`}</h3>
                <button
                  type="button"
                  disabled={lockedView}
                  onClick={() =>
                    setOpenOverlay((v) => (v === "refs-drawer" ? null : "refs-drawer"))
                  }
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-label font-medium transition-colors ${
                    openOverlay === "refs-drawer"
                      ? "border-foreground bg-primary text-primary-foreground"
                      : "border-border bg-card text-foreground hover:border-foreground/30"
                  } disabled:opacity-60`}
                >
                  <FolderOpen className="size-3.5" />
                  <span>{t`Select`}</span>
                </button>
              </div>
              {selectedAssets.length === 0 ? (
                <div className="rounded-[12px] border border-dashed border-foreground/25 px-3 py-3 text-center">
                  <p className="text-label text-muted-foreground">
                    {t`Pin reference docs or images from Library to keep results on track`}
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  {selectedAssets.map((asset) => (
                    <div
                      key={asset.id}
                      className="flex items-center justify-between gap-2 rounded-[10px] border border-border bg-card px-2.5 py-1.5"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {asset.kind === "image" ? (
                          <img
                            src={loomPersonalAssetsApi.fileUrl(asset.id)}
                            alt={asset.name}
                            className="size-5 shrink-0 rounded-[4px] object-cover"
                          />
                        ) : (
                          <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                        )}
                        <span className="truncate text-label text-foreground">{asset.name}</span>
                      </span>
                      {!lockedView && (
                        <button
                          type="button"
                          aria-label={t`Remove reference ${asset.name}`}
                          onClick={() => handleToggleAsset(asset.id)}
                          className="shrink-0 text-faint-foreground hover:text-foreground"
                        >
                          <X className="size-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* Output Preview (Only when step output exists) */}
        {stepRun?.outputText && (
          <div
            onMouseDown={stopCanvasInteraction}
            className="nodrag flex flex-col gap-1.5 rounded-[16px] border border-border/80 bg-background p-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-caption font-medium text-muted-foreground">
                {t`Output Preview`}
              </span>
              <button
                type="button"
                title={t`Copy output`}
                onClick={() => {
                  void navigator.clipboard.writeText(stepRun.outputText || "");
                  setCopiedOutput(true);
                  toast.success(t`Node output copied`);
                  setTimeout(() => setCopiedOutput(false), 1500);
                }}
                className="text-faint-foreground hover:text-foreground"
              >
                {copiedOutput ? (
                  <Check className="size-3.5 text-success" />
                ) : (
                  <Copy className="size-3.5" />
                )}
              </button>
            </div>
            <p className="line-clamp-4 whitespace-pre-wrap text-label leading-[18.5px] text-foreground">
              {stepRun.outputText}
            </p>
          </div>
        )}

        {stepRun?.status === "failed" && stepRun.error && (
          <div className="rounded-[12px] bg-destructive/15 px-3 py-2 text-label text-destructive">
            {stepRun.error}
          </div>
        )}

        {/* Primary CTA Button */}
        <button
          type="button"
          disabled={isRunningWorkflow}
          onMouseDown={stopCanvasInteraction}
          onClick={() => {
            if (stepRun) onRerunStep();
            else onRunWorkflow();
          }}
          className="nodrag flex w-full items-center justify-center gap-1.5 rounded-full bg-primary py-2.5 text-body font-medium text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.12)] transition-all duration-120 hover:bg-primary-hover active:scale-[0.99] disabled:opacity-50"
        >
          {isRunningWorkflow ? (
            <LoaderCircle className="size-4 animate-spin" />
          ) : (
            <>
              <span>{stepRun ? t`Rerun` : t`Run Step`}</span>
              {stepRun ? (
                <RotateCw className="size-3.5" />
              ) : (
                <Play className="size-3.5 fill-current" />
              )}
            </>
          )}
        </button>

        {/* Right Column Floating Drawer C: 挂载技能 (Top-Aligned to Outer White Card) */}
        {openOverlay === "skills-drawer" && (
          <aside
            aria-label={t`Attach skills`}
            onMouseDown={stopCanvasInteraction}
            className="nodrag nowheel absolute left-[calc(100%+48px)] top-0 z-50 flex w-80 flex-col gap-3 rounded-[24px] border border-border bg-card/95 p-3 shadow-2xl backdrop-blur-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-body font-semibold leading-[20px] tracking-[-0.14px] text-foreground">
                {t`Attach Skills`}
              </h3>
              <button
                type="button"
                aria-label={t`Close attach skills drawer`}
                onClick={() => setOpenOverlay(null)}
                className="rounded-full p-0.5 text-faint-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-2 rounded-[16px] border border-border bg-muted px-3 py-1.5 transition-colors duration-120 focus-within:border-foreground/30 focus-within:bg-card">
              <Search className="size-3.5 shrink-0 text-muted-foreground" />
              <input
                type="text"
                value={skillInput}
                onChange={(e) => setSkillInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && skillInput.trim()) {
                    e.preventDefault();
                    handleAddCustomSkill(skillInput);
                  }
                }}
                placeholder={t`Search installed skills, or type a name and press Enter...`}
                aria-label={t`Search or add skill`}
                className="w-full border-0 bg-transparent p-0 text-body-sm leading-[20px] text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
            </div>

            <div className="flex max-h-60 flex-col gap-1 overflow-y-auto">
              {filteredInstalledSkills.map((sk) => {
                const isMounted = mountedSkills.includes(sk.name);
                return (
                  <button
                    key={sk.name}
                    type="button"
                    onClick={() => handleToggleSkill(sk.name)}
                    className={`flex w-full items-center justify-between gap-2 rounded-[12px] px-2.5 py-2 text-left transition-colors ${
                      isMounted ? "bg-muted" : "hover:bg-muted/70"
                    }`}
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-body-sm font-medium text-foreground">
                        #{sk.name}
                      </span>
                      {sk.description && (
                        <span className="line-clamp-1 text-caption text-muted-foreground">
                          {sk.description}
                        </span>
                      )}
                    </span>
                    {isMounted && <Check className="size-3.5 shrink-0 text-foreground" />}
                  </button>
                );
              })}

              {trimmedSkillQuery && !hasExactSkillMatch && (
                <button
                  type="button"
                  onClick={() => handleAddCustomSkill(trimmedSkillQuery)}
                  className="flex w-full items-center gap-1.5 rounded-[12px] border border-dashed border-foreground/25 px-2.5 py-2 text-left text-label font-medium text-foreground hover:bg-muted"
                >
                  <Plus className="size-3.5 shrink-0" />
                  <span className="truncate">{t`Manually attach "${trimmedSkillQuery}"`}</span>
                </button>
              )}

              {filteredInstalledSkills.length === 0 && !trimmedSkillQuery && (
                <p className="py-3 text-center text-label text-muted-foreground">
                  {t`No installed skills in this workspace yet. Type a name and press Enter to attach manually.`}
                </p>
              )}
            </div>
          </aside>
        )}

        {/* Right Column Floating Drawer D: 参考资料 (Top-Aligned & Styled 1:1 with Asset 资料库 Drawer) */}
        {openOverlay === "refs-drawer" && (
          <aside
            aria-label={t`References`}
            onMouseDown={stopCanvasInteraction}
            className="nodrag nowheel absolute left-[calc(100%+48px)] top-0 z-50 flex w-80 flex-col gap-3 rounded-[24px] border border-border bg-card/95 p-3 shadow-2xl backdrop-blur-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between">
              <h3 className="text-body font-semibold leading-[20px] tracking-[-0.14px] text-foreground">
                {t`Library`}
              </h3>
              <div className="flex items-center gap-2">
                {onUploadAssets && (
                  <button
                    type="button"
                    disabled={uploadingAssets || lockedView}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 text-label font-medium text-muted-foreground transition-colors duration-120 hover:text-foreground disabled:opacity-50"
                  >
                    <Upload className="size-3.5" />
                    <span>{uploadingAssets ? t`Uploading` : t`Upload`}</span>
                  </button>
                )}
                <button
                  type="button"
                  aria-label={t`Close Library`}
                  onClick={() => setOpenOverlay(null)}
                  className="rounded-full p-0.5 text-faint-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </div>

            {/* Searchbar */}
            <ListSearchInput
              query={refSearch}
              setQuery={setRefSearch}
              label={t`Search files`}
              placeholder={t`Search files`}
              shape="default"
              size="sm"
              surface="muted"
            />

            {/* Filter Tabs */}
            <div className="flex items-center gap-1">
              {(
                [
                  { id: "all", label: t`Recent` },
                  { id: "image", label: t`Images` },
                  { id: "file", label: t`Files` },
                ] as const
              ).map((tab) => {
                const active = refFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRefFilter(tab.id)}
                    className={`rounded-full px-3 py-1 text-label font-medium leading-[16px] tracking-[0.1px] transition-colors duration-120 ${
                      active
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* 3-Column Asset Grid */}
            {filteredAssets.length === 0 ? (
              <div className="rounded-[12px] bg-background py-8 text-center text-label text-faint-foreground">
                {personalAssets.length === 0
                  ? t`No assets in Library yet. Click Upload above to add.`
                  : t`No matching assets`}
              </div>
            ) : (
              <div className="grid max-h-64 grid-cols-3 gap-2.5 overflow-y-auto p-1">
                {filteredAssets.map((asset) => {
                  const isSel = assetIds.includes(asset.id);
                  const isImage = asset.kind === "image";
                  const imgUrl = isImage ? loomPersonalAssetsApi.fileUrl(asset.id) : "";
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      disabled={lockedView}
                      onClick={() => handleToggleAsset(asset.id)}
                      className="group flex flex-col gap-1 text-left"
                    >
                      <div
                        className={`relative h-16 w-full overflow-hidden rounded-[12px] transition-all duration-120 ${
                          isSel
                            ? "border-2 border-foreground"
                            : "border border-border hover:border-foreground/30"
                        }`}
                      >
                        {isImage ? (
                          <img src={imgUrl} alt={asset.name} className="size-full object-cover" />
                        ) : (
                          <div className="flex size-full items-center justify-center bg-muted text-muted-foreground">
                            <FileText className="size-4" />
                          </div>
                        )}
                        {isSel && (
                          <span className="absolute right-1 top-1 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                            <Check className="size-2.5" />
                          </span>
                        )}
                      </div>
                      <span className="w-full truncate text-label leading-[18px] text-foreground">
                        {asset.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>
        )}
      </article>
    </div>
  );
}
