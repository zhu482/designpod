import { Handle, Position } from "@loom/canvas-workbench";
import type { LoomMediaModelsResult } from "@loom/contracts/ipc";
import type { LoomWorkflowNode, LoomWorkflowStepRun } from "@loom/contracts/workflow-graph";
import {
  AlignLeft,
  AtSign,
  Check,
  ChevronDown,
  Clock,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Layers,
  LayoutGrid as LayoutDashboard,
  LayoutGrid,
  Loader2,
  Lock,
  Maximize2,
  Play,
  Plus,
  Presentation,
  Shapes,
  Sparkles,
  Trash2,
  Type,
  LockOpen as Unlock,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

type ArtifactModality = "image" | "video" | "document" | "whiteboard" | "webpage" | "slides";

const MODALITY_SPECS: ReadonlyArray<{
  id: ArtifactModality;
  label: string;
  badge: string;
  cta: string;
  placeholder: string;
  icon: typeof ImageIcon;
}> = [
  {
    id: "image",
    label: "图片",
    badge: "画布 · 原生生图卡",
    cta: "生成图片",
    placeholder: "描述画面构图、风格与主体细节（将自动融合上游输入）",
    icon: ImageIcon,
  },
  {
    id: "video",
    label: "视频",
    badge: "画布 · 原生视频卡",
    cta: "生成视频",
    placeholder: "描述镜头动作、节奏与画面氛围（将自动融合上游输入）",
    icon: Film,
  },
  {
    id: "document",
    label: "文档",
    badge: "画布 · 原生文本卡",
    cta: "生成文档",
    placeholder: "描述文档结构、语气与重点内容（将自动融合上游输入）",
    icon: FileText,
  },
  {
    id: "whiteboard",
    label: "白板",
    badge: "画布 · 原生白板卡",
    cta: "生成白板",
    placeholder: "描述思维导图 / 推演白板的主题分支与逻辑层级",
    icon: LayoutGrid,
  },
  {
    id: "webpage",
    label: "网页",
    badge: "画布 · 原生网页卡",
    cta: "生成网页",
    placeholder: "描述互动网页的版式风格、核心模块与交互需求",
    icon: Globe,
  },
  {
    id: "slides",
    label: "演示文稿",
    badge: "画布 · 原生 PPT 卡",
    cta: "生成演示文稿",
    placeholder: "描述演示文稿的汇报主题、受众与视觉基调",
    icon: Presentation,
  },
];

const IMAGE_ASPECT_OPTIONS = [
  { id: "1:1", label: "1:1 · 方形" },
  { id: "16:9", label: "16:9 · 横屏" },
  { id: "9:16", label: "9:16 · 竖屏" },
  { id: "4:3", label: "4:3 · 标准" },
  { id: "3:4", label: "3:4 · 竖版" },
] as const;

const IMAGE_RESOLUTION_OPTIONS = [
  { id: "1K", label: "1K 标清" },
  { id: "2K", label: "2K 高清" },
  { id: "4K", label: "4K 超清" },
] as const;

const IMAGE_BACKGROUND_OPTIONS = [
  { id: "opaque", label: "不透明" },
  { id: "transparent", label: "透明" },
] as const;

const VIDEO_ASPECT_OPTIONS = [
  { id: "16:9", label: "16:9 · 横屏" },
  { id: "9:16", label: "9:16 · 竖屏" },
  { id: "1:1", label: "1:1 · 方形" },
] as const;

const VIDEO_LENGTH_OPTIONS = [
  { id: 5, label: "5 秒" },
  { id: 6, label: "6 秒" },
  { id: 8, label: "8 秒" },
  { id: 10, label: "10 秒" },
  { id: 15, label: "15 秒" },
] as const;

const VIDEO_RES_OPTIONS = [
  { id: "720p", label: "720p" },
  { id: "1080p", label: "1080p" },
] as const;

const DETAIL_LEVEL_OPTIONS = [
  { id: "compact", label: "精简（核心要点）" },
  { id: "standard", label: "标准（结构完整）" },
  { id: "detailed", label: "详尽（深度拆解）" },
] as const;

const DESTINATION_OPTIONS = [
  { id: "canvas", label: "自动落进当前设计画布", deliver: true },
  { id: "downstream", label: "仅传给下游节点", deliver: false },
] as const;

export interface LoomWorkflowArtifactCardProps {
  node: LoomWorkflowNode;
  mediaModels?: LoomMediaModelsResult | null | undefined;
  stepRun?: LoomWorkflowStepRun | undefined;
  selected: boolean;
  hasUpstreamInput: boolean;
  isRunningWorkflow: boolean;
  onUpdateNode: (patch: { title?: string; subtitle?: string; config?: Record<string, unknown> }) => void;
  onDeleteNode: () => void;
  onRunWorkflow: (triggerInput?: string) => void;
  onRerunStep: () => void;
  onPreviewImage?: ((url: string, title: string) => void) | undefined;
  statusBadge?: ReactNode;
}

export function LoomWorkflowArtifactCard({
  node,
  mediaModels,
  stepRun,
  selected,
  hasUpstreamInput,
  isRunningWorkflow,
  onUpdateNode,
  onDeleteNode,
  onRunWorkflow,
  onRerunStep,
  onPreviewImage,
  statusBadge,
}: LoomWorkflowArtifactCardProps) {
  const cardRootRef = useRef<HTMLDivElement | null>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [lockedView, setLockedView] = useState(false);
  const [openMenu, setOpenMenu] = useState<string | null>(null);

  useEffect(() => {
    setTitleDraft(node.title);
  }, [node.title]);

  useEffect(() => {
    if (!openMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (cardRootRef.current && !cardRootRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [openMenu]);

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

  const mediaSurface = node.config.surface === "video" ? "video" : "image";
  const explicitKind = typeof node.config.kind === "string" ? node.config.kind : "";
  const modality: ArtifactModality =
    explicitKind === "image" ||
    explicitKind === "video" ||
    explicitKind === "document" ||
    explicitKind === "whiteboard" ||
    explicitKind === "webpage" ||
    explicitKind === "slides"
      ? explicitKind
      : node.kind === "media"
        ? mediaSurface === "video"
          ? "video"
          : "image"
        : "document";

  const currentSpec =
    MODALITY_SPECS.find((m) => m.id === modality) ?? MODALITY_SPECS[2]!;
  const ModIcon = currentSpec.icon;

  const modelId = typeof node.config.model === "string" ? node.config.model : "";
  const imageAspect = typeof node.config.aspect === "string" ? node.config.aspect : "1:1";
  const videoAspect = typeof node.config.aspect === "string" ? node.config.aspect : "16:9";
  const imageResolution =
    typeof node.config.resolution === "string" ? node.config.resolution : "1K";
  const videoResolution =
    typeof node.config.resolution === "string" &&
    (node.config.resolution === "720p" || node.config.resolution === "1080p")
      ? node.config.resolution
      : "720p";
  const background =
    node.config.background === "transparent" ? "transparent" : "opaque";
  const videoLength = typeof node.config.length === "number" ? node.config.length : 5;
  const detailLevel =
    node.config.detailLevel === "compact" || node.config.detailLevel === "detailed"
      ? node.config.detailLevel
      : "standard";
  const artifactTitle =
    typeof node.config.title === "string" ? node.config.title : "";
  const deliverToCanvas = node.config.deliverToCanvas !== false;

  const promptText =
    (typeof node.config.prompt === "string" && node.config.prompt) ||
    (typeof node.config.requirements === "string" ? node.config.requirements : "");

  const imageModelSpecs = mediaModels?.image ?? [];
  const videoModelSpecs = mediaModels?.video ?? [];

  const ASPECT_SUFFIX: Readonly<Record<string, string>> = {
    "1:1": "方形",
    "16:9": "横屏",
    "9:16": "竖屏",
    "4:3": "标准",
    "3:4": "竖版",
  };
  const RES_SUFFIX: Readonly<Record<string, string>> = {
    "1K": "标清",
    "2K": "高清",
    "4K": "超清",
  };

  const imageAspectChoices =
    mediaModels?.aspects && mediaModels.aspects.length > 0
      ? mediaModels.aspects.map((id) => ({
          id,
          label: ASPECT_SUFFIX[id] ? `${id} · ${ASPECT_SUFFIX[id]}` : id,
        }))
      : IMAGE_ASPECT_OPTIONS;

  const videoAspectChoices =
    mediaModels?.aspects && mediaModels.aspects.length > 0
      ? mediaModels.aspects.map((id) => ({
          id,
          label: ASPECT_SUFFIX[id] ? `${id} · ${ASPECT_SUFFIX[id]}` : id,
        }))
      : VIDEO_ASPECT_OPTIONS;

  const imageResolutionChoices =
    mediaModels?.resolutions && mediaModels.resolutions.length > 0
      ? mediaModels.resolutions.map((id) => ({
          id,
          label: RES_SUFFIX[id] ? `${id} ${RES_SUFFIX[id]}` : id,
        }))
      : IMAGE_RESOLUTION_OPTIONS;

  const videoLengthChoices =
    mediaModels?.videoLengthsSec && mediaModels.videoLengthsSec.length > 0
      ? mediaModels.videoLengthsSec.map((sec) => ({
          id: String(sec),
          label: `${sec} 秒`,
        }))
      : VIDEO_LENGTH_OPTIONS.map((v) => ({
          id: String(v.id),
          label: v.label,
        }));

  const activeModelList = modality === "video" ? videoModelSpecs : imageModelSpecs;
  const defaultModelLabel = modality === "video" ? "默认视频模型" : "默认生图模型";
  const activeModelLabel =
    activeModelList.find((m) => m.id === modelId)?.label ||
    modelId ||
    defaultModelLabel;

  const toggleMenu = (key: string) => {
    if (lockedView) return;
    setOpenMenu((prev) => (prev === key ? null : key));
  };

  const renderSelectRow = (opts: {
    menuKey: string;
    label: string;
    icon: typeof ImageIcon;
    valueLabel: string;
    isLast?: boolean;
    choices: ReadonlyArray<{ id: string; label: string }>;
    selectedId: string;
    onSelect: (id: string) => void;
  }) => {
    const RowIcon = opts.icon;
    const isOpen = openMenu === opts.menuKey;
    return (
      <div
        key={opts.menuKey}
        className={`relative border-t border-[#E6E7EB]/60 ${
          opts.isLast ? "rounded-b-[16px]" : ""
        } ${isOpen ? "z-30" : ""}`}
      >
        <button
          type="button"
          disabled={lockedView}
          aria-expanded={isOpen}
          onClick={() => toggleMenu(opts.menuKey)}
          className={`flex w-full items-center justify-between px-3 py-2.5 text-left transition-colors duration-120 hover:bg-[#EFEFF2]/70 disabled:cursor-not-allowed disabled:opacity-75 ${
            opts.isLast ? "rounded-b-[16px]" : ""
          }`}
        >
          <span className="flex items-center gap-2 text-[#5B5E66]">
            <RowIcon className="size-3.5 shrink-0" />
            <span className="text-[13px] font-medium">{opts.label}</span>
          </span>
          <span className="flex min-w-0 items-center gap-1 text-[#141518]">
            <span className="max-w-[175px] truncate text-[12.5px]">{opts.valueLabel}</span>
            <ChevronDown className="size-3.5 shrink-0 text-[#8E929B]" />
          </span>
        </button>

        {isOpen && (
          <div
            role="menu"
            aria-label={opts.label}
            onMouseDown={stopCanvasInteraction}
            className="nodrag absolute right-1 top-[calc(100%+4px)] z-50 flex min-w-44 max-h-52 flex-col gap-0.5 overflow-y-auto rounded-[16px] border border-[#E6E7EB] bg-white/95 p-1.5 shadow-[0_12px_32px_rgba(20,21,24,0.14)] backdrop-blur-2xl"
          >
            {opts.choices.map((choice) => {
              const isSelected = choice.id === opts.selectedId;
              return (
                <button
                  key={choice.id}
                  type="button"
                  onClick={() => {
                    opts.onSelect(choice.id);
                    setOpenMenu(null);
                  }}
                  className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-[12.5px] text-[#141518] transition-colors ${
                    isSelected ? "bg-[#EFEFF2] font-medium" : "hover:bg-[#EFEFF2]/70"
                  }`}
                >
                  <span className="truncate">{choice.label}</span>
                  {isSelected && <Check className="size-3.5 shrink-0 text-[#141518]" />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const subtitleLabel =
    node.subtitle &&
    node.subtitle !== "画布产物" &&
    node.subtitle !== "生图/生视频/网页"
      ? node.subtitle
      : currentSpec.badge;

  const cardRingClass = selected
    ? "border-[#141518] ring-[3px] ring-[#141518]/10 shadow-[0_14px_34px_rgba(20,21,24,0.10)]"
    : "border-[#E6E7EB] shadow-[0_10px_28px_rgba(20,21,24,0.08)] hover:border-[#8E929B]/70";

  return (
    <div
      ref={cardRootRef}
      data-wf-drawer-open={openMenu !== null ? "true" : undefined}
      style={{ width: 384 }}
      className="group/wfnode relative flex flex-col gap-2 select-none"
    >
      {/* Floating Node Action Toolbar Above Card (Absolute Overlay) */}
      {selected && (
        <div
          role="toolbar"
          aria-label="节点操作"
          onMouseDown={stopCanvasInteraction}
          className="nodrag absolute bottom-[calc(100%+10px)] left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-[#E6E7EB] bg-white/95 px-2 py-1 shadow-lg backdrop-blur-xl"
        >
          <button
            type="button"
            title={lockedView ? "解锁卡片编辑" : "锁定卡片"}
            aria-label={lockedView ? "解锁卡片编辑" : "锁定卡片"}
            onClick={() =>
              setLockedView((v) => {
                const next = !v;
                if (next) setOpenMenu(null);
                return next;
              })
            }
            className={`flex size-7 items-center justify-center rounded-full transition-colors duration-120 ${
              lockedView
                ? "bg-[#EFEFF2] text-[#141518]"
                : "text-[#5B5E66] hover:bg-[#EFEFF2] hover:text-[#141518]"
            }`}
          >
            {lockedView ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
          </button>
          <div className="mx-0.5 h-3.5 w-px bg-[#E6E7EB]" />
          <button
            type="button"
            title="删除节点"
            aria-label="删除节点"
            onClick={(e) => {
              e.stopPropagation();
              onDeleteNode();
            }}
            className="flex size-7 items-center justify-center rounded-full text-[#5B5E66] transition-colors duration-120 hover:bg-[#FFDAD6] hover:text-[#93000A]"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      )}

      {/* Outside Eyebrow Header (Matches html (13).html) */}
      <div className="flex cursor-grab items-center justify-between gap-2 px-1 active:cursor-grabbing">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-[14px] font-medium leading-[20px] tracking-[-0.07px] text-[#141518]">
            <ModIcon className="size-3.5 shrink-0 text-[#5B5E66]" />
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
                className="nodrag w-28 rounded-md border border-[#E6E7EB] bg-white px-1.5 py-0.5 text-[13px] font-medium text-[#141518] outline-none"
              />
            ) : (
              <button
                type="button"
                onMouseDown={stopCanvasInteraction}
                onDoubleClick={() => {
                  if (!lockedView) setEditingTitle(true);
                }}
                className="truncate text-left hover:text-black"
                title="双击重命名"
              >
                {node.title}
              </button>
            )}
          </span>
          <span className="truncate rounded-full border border-[#E6E7EB] bg-white/90 px-3 py-1 text-[12px] font-medium leading-[16px] tracking-[0.1px] text-[#5B5E66]">
            {subtitleLabel}
          </span>
        </div>

        <div className="nodrag flex shrink-0 items-center gap-1">
          {statusBadge}
        </div>
      </div>

      {/* Outer Card Shell */}
      <article
        className={`relative flex flex-col gap-2 rounded-[24px] border bg-white p-2 transition-all duration-150 ${cardRingClass}`}
      >
        {/* Left Input Port (•) Outside Card */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-full top-1/2 h-px w-3 -translate-y-1/2 bg-[#E6E7EB]"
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
          className="!flex !items-center !justify-center !rounded-full !border !border-[#E6E7EB] !bg-white !shadow-md"
        >
          <span
            aria-hidden="true"
            className={`pointer-events-none size-2 rounded-full ${
              hasUpstreamInput ? "bg-[#2E9E5B]" : "bg-[#5B5E66]"
            }`}
          />
        </Handle>

        {/* Right Output Port (+) Outside Card */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-full top-1/2 h-px w-3 -translate-y-1/2 bg-[#E6E7EB]"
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
          className="!flex !items-center !justify-center !rounded-full !border !border-[#E6E7EB] !bg-white !text-[#5B5E66] !shadow-md transition-colors hover:!border-[#141518] hover:!text-[#141518]"
        >
          <Plus className="pointer-events-none size-3.5" />
        </Handle>

        {/* Bottom-Right Corner Accent */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1 -right-1 size-4 rounded-br-[22px] border-b-2 border-r-2 border-[#141518]/65 opacity-0 transition-opacity duration-150 group-hover/wfnode:opacity-100"
        />

        {/* SECTION 1: Tonal Parameter Container */}
        <div
          onMouseDown={stopCanvasInteraction}
          className={`nodrag relative flex flex-col rounded-[16px] border border-[#E6E7EB]/80 bg-[#F5F5F7] ${
            openMenu !== null ? "z-30" : ""
          }`}
        >
          {/* Row 1: Artifact Type Selector */}
          <div className={`relative ${openMenu === "type" ? "z-30" : ""}`}>
            <button
              type="button"
              disabled={lockedView}
              aria-expanded={openMenu === "type"}
              onClick={() => toggleMenu("type")}
              className="flex w-full items-center justify-between rounded-t-[16px] px-3 py-2.5 text-left transition-colors duration-120 hover:bg-[#EFEFF2]/70 disabled:cursor-not-allowed disabled:opacity-75"
            >
              <span className="flex items-center gap-2 text-[#5B5E66]">
                <Shapes className="size-3.5 shrink-0" />
                <span className="text-[13px] font-medium">产物类型</span>
              </span>
              <span className="flex items-center gap-1.5 text-[#141518]">
                <ModIcon className="size-3.5 text-[#5B5E66]" />
                <span className="text-[13px] font-semibold">{currentSpec.label}</span>
                <ChevronDown className="size-3.5 text-[#8E929B]" />
              </span>
            </button>

            {openMenu === "type" && (
              <div
                role="menu"
                aria-label="选择产物类型"
                onMouseDown={stopCanvasInteraction}
                className="nodrag absolute right-1 top-[calc(100%+4px)] z-50 flex w-52 flex-col gap-0.5 rounded-[16px] border border-[#E6E7EB] bg-white/95 p-1.5 shadow-[0_12px_32px_rgba(20,21,24,0.14)] backdrop-blur-2xl"
              >
                {MODALITY_SPECS.map((spec) => {
                  const SpecIcon = spec.icon;
                  const isSel = spec.id === modality;
                  return (
                    <button
                      key={spec.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onUpdateNode({
                          config: {
                            ...node.config,
                            kind: spec.id,
                            ...(spec.id === "image" || spec.id === "video"
                              ? { surface: spec.id }
                              : {}),
                          },
                        });
                        setOpenMenu(null);
                      }}
                      className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-[13px] text-[#141518] transition-colors ${
                        isSel ? "bg-[#EFEFF2] font-medium" : "hover:bg-[#EFEFF2]/70"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <SpecIcon className="size-3.5 text-[#5B5E66]" />
                        <span>{spec.label}</span>
                      </span>
                      {isSel && <Check className="size-3.5 text-[#141518]" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Modality-Specific Parameter Rows */}
          {modality === "image" && (
            <>
              {renderSelectRow({
                menuKey: "image-model",
                label: "生成模型",
                icon: Sparkles,
                valueLabel: activeModelLabel,
                selectedId: modelId,
                choices: [
                  { id: "", label: "默认生图模型" },
                  ...imageModelSpecs.map((m) => ({
                    id: m.id,
                    label: m.label || m.id,
                  })),
                ],
                onSelect: (id) =>
                  onUpdateNode({ config: { ...node.config, model: id } }),
              })}

              {renderSelectRow({
                menuKey: "image-aspect",
                label: "画面比例",
                icon: Maximize2,
                valueLabel:
                  imageAspectChoices.find((a) => a.id === imageAspect)?.label ||
                  imageAspect,
                selectedId: imageAspect,
                choices: imageAspectChoices,
                onSelect: (id) =>
                  onUpdateNode({ config: { ...node.config, aspect: id } }),
              })}

              {renderSelectRow({
                menuKey: "image-resolution",
                label: "清晰度",
                icon: Sparkles,
                valueLabel:
                  imageResolutionChoices.find((r) => r.id === imageResolution)?.label ||
                  imageResolution,
                selectedId: imageResolution,
                choices: imageResolutionChoices,
                onSelect: (id) =>
                  onUpdateNode({ config: { ...node.config, resolution: id } }),
              })}

              {renderSelectRow({
                menuKey: "image-bg",
                label: "背景",
                icon: Layers,
                valueLabel:
                  IMAGE_BACKGROUND_OPTIONS.find((b) => b.id === background)?.label ||
                  "不透明",
                selectedId: background,
                choices: IMAGE_BACKGROUND_OPTIONS,
                onSelect: (id) =>
                  onUpdateNode({ config: { ...node.config, background: id } }),
              })}
            </>
          )}

          {modality === "video" && (
            <>
              {renderSelectRow({
                menuKey: "video-model",
                label: "生成模型",
                icon: Sparkles,
                valueLabel: activeModelLabel,
                selectedId: modelId,
                choices: [
                  { id: "", label: "默认视频模型" },
                  ...videoModelSpecs.map((m) => ({
                    id: m.id,
                    label: m.label || m.id,
                  })),
                ],
                onSelect: (id) =>
                  onUpdateNode({ config: { ...node.config, model: id } }),
              })}

              {renderSelectRow({
                menuKey: "video-aspect",
                label: "画面比例",
                icon: Maximize2,
                valueLabel:
                  videoAspectChoices.find((a) => a.id === videoAspect)?.label ||
                  videoAspect,
                selectedId: videoAspect,
                choices: videoAspectChoices,
                onSelect: (id) =>
                  onUpdateNode({ config: { ...node.config, aspect: id } }),
              })}

              {renderSelectRow({
                menuKey: "video-length",
                label: "视频时长",
                icon: Clock,
                valueLabel: `${videoLength} 秒`,
                selectedId: String(videoLength),
                choices: videoLengthChoices,
                onSelect: (id) =>
                  onUpdateNode({ config: { ...node.config, length: Number(id) } }),
              })}

              {renderSelectRow({
                menuKey: "video-res",
                label: "清晰度",
                icon: Film,
                valueLabel: videoResolution,
                selectedId: videoResolution,
                choices: VIDEO_RES_OPTIONS,
                onSelect: (id) =>
                  onUpdateNode({ config: { ...node.config, resolution: id } }),
              })}
            </>
          )}

          {(modality === "document" ||
            modality === "whiteboard" ||
            modality === "webpage" ||
            modality === "slides") && (
            <>
              <div className="flex items-center justify-between gap-2 border-t border-[#E6E7EB]/60 px-3 py-2.5">
                <span className="flex shrink-0 items-center gap-2 text-[#5B5E66]">
                  <Type className="size-3.5" />
                  <span className="text-[13px] font-medium">成品名称</span>
                </span>
                <input
                  type="text"
                  disabled={lockedView}
                  value={artifactTitle}
                  onChange={(e) =>
                    onUpdateNode({ config: { ...node.config, title: e.target.value } })
                  }
                  placeholder="自动命名，或输入成品标题"
                  aria-label="成品名称"
                  className="w-44 border-0 bg-transparent p-0 text-right text-[12.5px] text-[#141518] placeholder:text-[#8E929B] focus:outline-none disabled:opacity-75"
                />
              </div>

              {(modality === "document" || modality === "slides") &&
                renderSelectRow({
                  menuKey: "detail-level",
                  label: "篇幅档位",
                  icon: AlignLeft,
                  valueLabel:
                    DETAIL_LEVEL_OPTIONS.find((d) => d.id === detailLevel)?.label ||
                    "标准（结构完整）",
                  selectedId: detailLevel,
                  choices: DETAIL_LEVEL_OPTIONS,
                  onSelect: (id) =>
                    onUpdateNode({ config: { ...node.config, detailLevel: id } }),
                })}
            </>
          )}

          {/* Destination Row (Always Last) */}
          {renderSelectRow({
            menuKey: "destination",
            label: "落到画布",
            icon: LayoutDashboard,
            isLast: true,
            valueLabel: deliverToCanvas ? "自动落进当前设计画布" : "仅传给下游节点",
            selectedId: deliverToCanvas ? "canvas" : "downstream",
            choices: DESTINATION_OPTIONS.map((d) => ({ id: d.id, label: d.label })),
            onSelect: (id) =>
              onUpdateNode({
                config: { ...node.config, deliverToCanvas: id === "canvas" },
              }),
          })}
        </div>

        {/* SECTION 2: Prompt Input Box */}
        <div
          onMouseDown={stopCanvasInteraction}
          className="nodrag flex flex-col gap-1.5 rounded-[16px] border border-[#E6E7EB]/80 bg-[#F5F5F7] p-2.5"
        >
          <textarea
            ref={promptRef}
            rows={3}
            disabled={lockedView}
            aria-label="产物生成提示词"
            value={promptText}
            onChange={(e) =>
              onUpdateNode({
                config: {
                  ...node.config,
                  prompt: e.target.value,
                  requirements: e.target.value,
                },
              })
            }
            placeholder={currentSpec.placeholder}
            className="w-full resize-none bg-transparent text-[13px] leading-[1.6] text-[#141518] placeholder:text-[#8E929B] focus:outline-none disabled:cursor-not-allowed disabled:opacity-75"
          />
          <div className="flex items-center justify-between border-t border-[#E6E7EB]/60 pt-1.5">
            <button
              type="button"
              disabled={lockedView}
              onClick={() => {
                const next = `${promptText}${promptText && !promptText.endsWith(" ") ? " " : ""}{{input}} `;
                onUpdateNode({
                  config: {
                    ...node.config,
                    prompt: next,
                    requirements: next,
                  },
                });
                setTimeout(() => promptRef.current?.focus(), 0);
              }}
              className="inline-flex items-center gap-1 rounded-full border border-[#E6E7EB] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#5B5E66] transition-colors hover:bg-[#EFEFF2] hover:text-[#141518] disabled:opacity-60"
            >
              <AtSign className="size-3" />
              <span>引用上游输入</span>
            </button>
            <span className="font-mono text-[11.5px] text-[#5B5E66]">{promptText.length} 字</span>
          </div>
        </div>

        {/* Result Preview / Error */}
        {stepRun?.outputImageUrl ? (
          <div
            onMouseDown={stopCanvasInteraction}
            onClick={() => onPreviewImage?.(stepRun.outputImageUrl!, node.title)}
            title="点击查看大图"
            className="nodrag cursor-pointer overflow-hidden rounded-[14px] border border-[#E6E7EB] bg-[#F5F5F7]"
          >
            <img
              src={stepRun.outputImageUrl}
              alt={node.title}
              className="h-44 w-full object-cover"
            />
          </div>
        ) : stepRun?.outputText ? (
          <div className="rounded-[12px] bg-[#2E9E5B]/10 px-3 py-2 text-[11.5px] text-[#2E9E5B] line-clamp-2">
            {stepRun.outputText}
          </div>
        ) : null}

        {stepRun?.status === "failed" && stepRun.error && (
          <div className="rounded-[12px] bg-[#FFDAD6] px-3 py-2 text-[11.5px] text-[#93000A]">
            {stepRun.error}
          </div>
        )}

        {/* Primary Action Button */}
        <button
          type="button"
          disabled={isRunningWorkflow}
          onMouseDown={stopCanvasInteraction}
          onClick={() => {
            if (stepRun) onRerunStep();
            else onRunWorkflow();
          }}
          className="nodrag flex w-full items-center justify-center gap-1.5 rounded-[16px] bg-[#141518] py-2.5 text-[14px] font-medium text-white shadow-[0_2px_8px_rgba(20,21,24,0.12)] transition-all duration-120 hover:bg-black active:scale-[0.99] disabled:opacity-50"
        >
          {isRunningWorkflow ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <>
              <span>{currentSpec.cta}</span>
              <Play className="size-3.5 fill-current" />
            </>
          )}
        </button>
      </article>
    </div>
  );
}
