import type { LoomMediaModelsResult } from "@designpod/canvas-contracts/ipc";
import type {
  LoomWorkflowNode,
  LoomWorkflowStepRun,
} from "@designpod/canvas-contracts/workflow-graph";
import { scopeLoomHttpUrl } from "@designpod/canvas-host/loom-file-url";
import { Handle, Position } from "@designpod/canvas-workbench";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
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
  LoaderCircle,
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
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { selectedSpaceId } from "../../../lib/query/rpc";

type ArtifactModality = "image" | "video" | "document" | "whiteboard" | "webpage" | "slides";

const MODALITY_SPECS: ReadonlyArray<{
  id: ArtifactModality;
  label: MessageDescriptor;
  badge: MessageDescriptor;
  cta: MessageDescriptor;
  placeholder: MessageDescriptor;
  icon: typeof ImageIcon;
}> = [
  {
    id: "image",
    label: msg`Image`,
    badge: msg`Canvas · Native Image Card`,
    cta: msg`Generate Image`,
    placeholder: msg`Describe composition, style, and subject details (upstream input will be merged automatically)`,
    icon: ImageIcon,
  },
  {
    id: "video",
    label: msg`Video`,
    badge: msg`Canvas · Native Video Card`,
    cta: msg`Generate Video`,
    placeholder: msg`Describe camera motion, pacing, and mood (upstream input will be merged automatically)`,
    icon: Film,
  },
  {
    id: "document",
    label: msg`Document`,
    badge: msg`Canvas · Native Text Card`,
    cta: msg`Generate Document`,
    placeholder: msg`Describe document structure, tone, and key points (upstream input will be merged automatically)`,
    icon: FileText,
  },
  {
    id: "whiteboard",
    label: msg`Whiteboard`,
    badge: msg`Canvas · Native Whiteboard Card`,
    cta: msg`Generate Whiteboard`,
    placeholder: msg`Describe mind map / whiteboard topic branches and hierarchy`,
    icon: LayoutGrid,
  },
  {
    id: "webpage",
    label: msg`Webpage`,
    badge: msg`Canvas · Native Webpage Card`,
    cta: msg`Generate Webpage`,
    placeholder: msg`Describe interactive webpage layout style, core modules, and interactions`,
    icon: Globe,
  },
  {
    id: "slides",
    label: msg`Slides`,
    badge: msg`Canvas · Native Slides Card`,
    cta: msg`Generate Slides`,
    placeholder: msg`Describe presentation topic, audience, and visual tone`,
    icon: Presentation,
  },
];

const IMAGE_ASPECT_OPTIONS = [
  { id: "1:1", label: msg`1:1 · Square` },
  { id: "16:9", label: msg`16:9 · Landscape` },
  { id: "9:16", label: msg`9:16 · Portrait` },
  { id: "4:3", label: msg`4:3 · Standard` },
  { id: "3:4", label: msg`3:4 · Vertical` },
] as const;

const IMAGE_RESOLUTION_OPTIONS = [
  { id: "1K", label: msg`1K Standard` },
  { id: "2K", label: msg`2K HD` },
  { id: "4K", label: msg`4K Ultra HD` },
] as const;

const IMAGE_BACKGROUND_OPTIONS = [
  { id: "opaque", label: msg`Opaque` },
  { id: "transparent", label: msg`Transparent` },
] as const;

const VIDEO_ASPECT_OPTIONS = [
  { id: "16:9", label: msg`16:9 · Landscape` },
  { id: "9:16", label: msg`9:16 · Portrait` },
  { id: "1:1", label: msg`1:1 · Square` },
] as const;

const VIDEO_LENGTH_OPTIONS = [
  { id: 5, label: msg`5s` },
  { id: 6, label: msg`6s` },
  { id: 8, label: msg`8s` },
  { id: 10, label: msg`10s` },
  { id: 15, label: msg`15s` },
] as const;

const VIDEO_RES_OPTIONS = [
  { id: "720p", label: "720p" },
  { id: "1080p", label: "1080p" },
] as const;

const DETAIL_LEVEL_OPTIONS = [
  { id: "compact", label: msg`Compact (key points)` },
  { id: "standard", label: msg`Standard (full structure)` },
  { id: "detailed", label: msg`Detailed (deep breakdown)` },
] as const;

const DESTINATION_OPTIONS = [
  { id: "canvas", label: msg`Auto-place on current canvas`, deliver: true },
  { id: "downstream", label: msg`Pass to downstream nodes only`, deliver: false },
] as const;

export interface LoomWorkflowArtifactCardProps {
  node: LoomWorkflowNode;
  mediaModels?: LoomMediaModelsResult | null | undefined;
  stepRun?: LoomWorkflowStepRun | undefined;
  selected: boolean;
  hasUpstreamInput: boolean;
  isRunningWorkflow: boolean;
  onUpdateNode: (patch: {
    title?: string;
    subtitle?: string;
    config?: Record<string, unknown>;
  }) => void;
  onDeleteNode: () => void;
  onRunWorkflow: (triggerInput?: string) => void;
  onRerunStep: () => void;
  onPreviewImage?: ((url: string, title: string) => void) | undefined;
  onOpenCanvasCard?: ((cardId: string) => void) | undefined;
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
  onOpenCanvasCard,
  statusBadge,
}: LoomWorkflowArtifactCardProps) {
  const { t, i18n } = useLingui();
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

  const currentSpec = MODALITY_SPECS.find((m) => m.id === modality) ?? MODALITY_SPECS[2]!;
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
  const background = node.config.background === "transparent" ? "transparent" : "opaque";
  const videoLength = typeof node.config.length === "number" ? node.config.length : 5;
  const detailLevel =
    node.config.detailLevel === "compact" || node.config.detailLevel === "detailed"
      ? node.config.detailLevel
      : "standard";
  const artifactTitle = typeof node.config.title === "string" ? node.config.title : "";
  const deliverToCanvas = node.config.deliverToCanvas !== false;

  const promptText =
    typeof node.config.prompt === "string" && node.config.prompt.trim().length > 0
      ? node.config.prompt
      : typeof node.config.requirements === "string"
        ? node.config.requirements
        : typeof node.config.prompt === "string"
          ? node.config.prompt
          : "";
  const scopedOutputImageUrl = stepRun?.outputImageUrl
    ? scopeLoomHttpUrl(stepRun.outputImageUrl, selectedSpaceId())
    : undefined;

  const imageModelSpecs = mediaModels?.image ?? [];
  const videoModelSpecs = mediaModels?.video ?? [];

  const ASPECT_SUFFIX: Readonly<Record<string, string>> = {
    "1:1": t`Square`,
    "16:9": t`Landscape`,
    "9:16": t`Portrait`,
    "4:3": t`Standard`,
    "3:4": t`Vertical`,
  };
  const RES_SUFFIX: Readonly<Record<string, string>> = {
    "1K": t`Standard`,
    "2K": t`HD`,
    "4K": t`Ultra HD`,
  };

  const imageAspectChoices =
    mediaModels?.aspects && mediaModels.aspects.length > 0
      ? mediaModels.aspects.map((id) => ({
          id,
          label: ASPECT_SUFFIX[id] ? `${id} · ${ASPECT_SUFFIX[id]}` : id,
        }))
      : IMAGE_ASPECT_OPTIONS.map((o) => ({ id: o.id, label: i18n._(o.label) }));

  const videoAspectChoices =
    mediaModels?.aspects && mediaModels.aspects.length > 0
      ? mediaModels.aspects.map((id) => ({
          id,
          label: ASPECT_SUFFIX[id] ? `${id} · ${ASPECT_SUFFIX[id]}` : id,
        }))
      : VIDEO_ASPECT_OPTIONS.map((o) => ({ id: o.id, label: i18n._(o.label) }));

  const imageResolutionChoices =
    mediaModels?.resolutions && mediaModels.resolutions.length > 0
      ? mediaModels.resolutions.map((id) => ({
          id,
          label: RES_SUFFIX[id] ? `${id} ${RES_SUFFIX[id]}` : id,
        }))
      : IMAGE_RESOLUTION_OPTIONS.map((o) => ({ id: o.id, label: i18n._(o.label) }));

  const videoLengthChoices =
    mediaModels?.videoLengthsSec && mediaModels.videoLengthsSec.length > 0
      ? mediaModels.videoLengthsSec.map((sec) => ({
          id: String(sec),
          label: t`${sec}s`,
        }))
      : VIDEO_LENGTH_OPTIONS.map((v) => ({
          id: String(v.id),
          label: i18n._(v.label),
        }));

  const activeModelList = modality === "video" ? videoModelSpecs : imageModelSpecs;
  const defaultModelLabel = modality === "video" ? t`Default video model` : t`Default image model`;
  const activeModelLabel =
    activeModelList.find((m) => m.id === modelId)?.label || modelId || defaultModelLabel;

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
        className={`relative border-t border-border/60 ${
          opts.isLast ? "rounded-b-[16px]" : ""
        } ${isOpen ? "z-30" : ""}`}
      >
        <button
          type="button"
          disabled={lockedView}
          aria-expanded={isOpen}
          onClick={() => toggleMenu(opts.menuKey)}
          className={`flex w-full items-center justify-between px-3 py-2.5 text-left transition-colors duration-120 hover:bg-muted/70 disabled:cursor-not-allowed disabled:opacity-75 ${
            opts.isLast ? "rounded-b-[16px]" : ""
          }`}
        >
          <span className="flex items-center gap-2 text-muted-foreground">
            <RowIcon className="size-3.5 shrink-0" />
            <span className="text-body-sm font-medium">{opts.label}</span>
          </span>
          <span className="flex min-w-0 items-center gap-1 text-foreground">
            <span className="max-w-[175px] truncate text-body-sm">{opts.valueLabel}</span>
            <ChevronDown className="size-3.5 shrink-0 text-faint-foreground" />
          </span>
        </button>

        {isOpen && (
          <div
            role="menu"
            aria-label={opts.label}
            onMouseDown={stopCanvasInteraction}
            className="nodrag absolute right-1 top-[calc(100%+4px)] z-[var(--z-popover,50)] flex min-w-44 max-h-52 flex-col gap-0.5 overflow-y-auto rounded-lg border border-foreground/10 bg-popover p-1 shadow-md"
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
                  className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-body-sm text-foreground transition-colors ${
                    isSelected ? "bg-muted font-medium" : "hover:bg-muted/70"
                  }`}
                >
                  <span className="truncate">{choice.label}</span>
                  {isSelected && <Check className="size-3.5 shrink-0 text-foreground" />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const subtitleLabel =
    node.subtitle && node.subtitle !== "画布产物" && node.subtitle !== "生图/生视频/网页"
      ? node.subtitle
      : i18n._(currentSpec.badge);

  const cardRingClass = selected
    ? "border-foreground ring-[3px] ring-foreground/10 shadow-[0_14px_34px_rgba(20,21,24,0.10)]"
    : "border-border shadow-[0_10px_28px_rgba(20,21,24,0.08)] hover:border-foreground/25";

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
                if (next) setOpenMenu(null);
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

      {/* Outside Eyebrow Header (Matches html (13).html) */}
      <div className="flex cursor-grab items-center justify-between gap-2 px-1 active:cursor-grabbing">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-body font-medium leading-[20px] tracking-[-0.07px] text-foreground">
            <ModIcon className="size-3.5 shrink-0 text-muted-foreground" />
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

        {/* SECTION 1: Tonal Parameter Container */}
        <div
          onMouseDown={stopCanvasInteraction}
          className={`nodrag relative flex flex-col rounded-[16px] border border-border/80 bg-background ${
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
              className="flex w-full items-center justify-between rounded-t-[16px] px-3 py-2.5 text-left transition-colors duration-120 hover:bg-muted/70 disabled:cursor-not-allowed disabled:opacity-75"
            >
              <span className="flex items-center gap-2 text-muted-foreground">
                <Shapes className="size-3.5 shrink-0" />
                <span className="text-body-sm font-medium">{t`Output Type`}</span>
              </span>
              <span className="flex items-center gap-1.5 text-foreground">
                <ModIcon className="size-3.5 text-muted-foreground" />
                <span className="text-body-sm font-semibold">{i18n._(currentSpec.label)}</span>
                <ChevronDown className="size-3.5 text-faint-foreground" />
              </span>
            </button>

            {openMenu === "type" && (
              <div
                role="menu"
                aria-label={t`Select output type`}
                onMouseDown={stopCanvasInteraction}
                className="nodrag absolute right-1 top-[calc(100%+4px)] z-[var(--z-popover,50)] flex w-52 flex-col gap-0.5 rounded-lg border border-foreground/10 bg-popover p-1 shadow-md"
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
                        const nextCfg: Record<string, unknown> = {
                          ...node.config,
                          kind: spec.id,
                        };
                        if (spec.id !== modality) {
                          delete nextCfg.model;
                          if (spec.id === "image") {
                            nextCfg.surface = "image";
                            nextCfg.aspect = "1:1";
                            nextCfg.resolution = "1K";
                            delete nextCfg.length;
                          } else if (spec.id === "video") {
                            nextCfg.surface = "video";
                            nextCfg.aspect = "16:9";
                            nextCfg.resolution = "720p";
                            nextCfg.length = 5;
                            delete nextCfg.background;
                          } else {
                            delete nextCfg.surface;
                            delete nextCfg.aspect;
                            delete nextCfg.resolution;
                            delete nextCfg.length;
                            delete nextCfg.background;
                          }
                        }
                        onUpdateNode({ config: nextCfg });
                        setOpenMenu(null);
                      }}
                      className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-1.5 text-left text-body-sm text-foreground transition-colors ${
                        isSel ? "bg-muted font-medium" : "hover:bg-muted/70"
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <SpecIcon className="size-3.5 text-muted-foreground" />
                        <span>{i18n._(spec.label)}</span>
                      </span>
                      {isSel && <Check className="size-3.5 text-foreground" />}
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
                label: t`Model`,
                icon: Sparkles,
                valueLabel: activeModelLabel,
                selectedId: modelId,
                choices: [
                  { id: "", label: t`Default image model` },
                  ...imageModelSpecs.map((m) => ({
                    id: m.id,
                    label: m.label || m.id,
                  })),
                ],
                onSelect: (id) => onUpdateNode({ config: { ...node.config, model: id } }),
              })}

              {renderSelectRow({
                menuKey: "image-aspect",
                label: t`Aspect Ratio`,
                icon: Maximize2,
                valueLabel:
                  imageAspectChoices.find((a) => a.id === imageAspect)?.label || imageAspect,
                selectedId: imageAspect,
                choices: imageAspectChoices,
                onSelect: (id) => onUpdateNode({ config: { ...node.config, aspect: id } }),
              })}

              {renderSelectRow({
                menuKey: "image-resolution",
                label: t`Resolution`,
                icon: Sparkles,
                valueLabel:
                  imageResolutionChoices.find((r) => r.id === imageResolution)?.label ||
                  imageResolution,
                selectedId: imageResolution,
                choices: imageResolutionChoices,
                onSelect: (id) => onUpdateNode({ config: { ...node.config, resolution: id } }),
              })}

              {renderSelectRow({
                menuKey: "image-bg",
                label: t`Background`,
                icon: Layers,
                valueLabel: (() => {
                  const found = IMAGE_BACKGROUND_OPTIONS.find((b) => b.id === background);
                  return found ? i18n._(found.label) : t`Opaque`;
                })(),
                selectedId: background,
                choices: IMAGE_BACKGROUND_OPTIONS.map((b) => ({
                  id: b.id,
                  label: i18n._(b.label),
                })),
                onSelect: (id) => onUpdateNode({ config: { ...node.config, background: id } }),
              })}
            </>
          )}

          {modality === "video" && (
            <>
              {renderSelectRow({
                menuKey: "video-model",
                label: t`Model`,
                icon: Sparkles,
                valueLabel: activeModelLabel,
                selectedId: modelId,
                choices: [
                  { id: "", label: t`Default video model` },
                  ...videoModelSpecs.map((m) => ({
                    id: m.id,
                    label: m.label || m.id,
                  })),
                ],
                onSelect: (id) => onUpdateNode({ config: { ...node.config, model: id } }),
              })}

              {renderSelectRow({
                menuKey: "video-aspect",
                label: t`Aspect Ratio`,
                icon: Maximize2,
                valueLabel:
                  videoAspectChoices.find((a) => a.id === videoAspect)?.label || videoAspect,
                selectedId: videoAspect,
                choices: videoAspectChoices,
                onSelect: (id) => onUpdateNode({ config: { ...node.config, aspect: id } }),
              })}

              {renderSelectRow({
                menuKey: "video-length",
                label: t`Duration`,
                icon: Clock,
                valueLabel: t`${videoLength}s`,
                selectedId: String(videoLength),
                choices: videoLengthChoices,
                onSelect: (id) => onUpdateNode({ config: { ...node.config, length: Number(id) } }),
              })}

              {renderSelectRow({
                menuKey: "video-res",
                label: t`Resolution`,
                icon: Film,
                valueLabel: videoResolution,
                selectedId: videoResolution,
                choices: VIDEO_RES_OPTIONS,
                onSelect: (id) => onUpdateNode({ config: { ...node.config, resolution: id } }),
              })}
            </>
          )}

          {(modality === "document" ||
            modality === "whiteboard" ||
            modality === "webpage" ||
            modality === "slides") && (
            <>
              <div className="flex items-center justify-between gap-2 border-t border-border/60 px-3 py-2.5">
                <span className="flex shrink-0 items-center gap-2 text-muted-foreground">
                  <Type className="size-3.5" />
                  <span className="text-body-sm font-medium">{t`Output Title`}</span>
                </span>
                <input
                  type="text"
                  disabled={lockedView}
                  value={artifactTitle}
                  onChange={(e) =>
                    onUpdateNode({ config: { ...node.config, title: e.target.value } })
                  }
                  placeholder={t`Auto-named, or enter title`}
                  aria-label={t`Output title`}
                  className="w-44 border-0 bg-transparent p-0 text-right text-body-sm text-foreground placeholder:text-faint-foreground focus:outline-none disabled:opacity-75"
                />
              </div>

              {(modality === "document" || modality === "slides") &&
                renderSelectRow({
                  menuKey: "detail-level",
                  label: t`Detail Level`,
                  icon: AlignLeft,
                  valueLabel: (() => {
                    const found = DETAIL_LEVEL_OPTIONS.find((d) => d.id === detailLevel);
                    return found ? i18n._(found.label) : t`Standard (full structure)`;
                  })(),
                  selectedId: detailLevel,
                  choices: DETAIL_LEVEL_OPTIONS.map((d) => ({
                    id: d.id,
                    label: i18n._(d.label),
                  })),
                  onSelect: (id) => onUpdateNode({ config: { ...node.config, detailLevel: id } }),
                })}
            </>
          )}

          {/* Destination Row (Always Last) */}
          {renderSelectRow({
            menuKey: "destination",
            label: t`Canvas Delivery`,
            icon: LayoutDashboard,
            isLast: true,
            valueLabel: deliverToCanvas
              ? t`Auto-place on current canvas`
              : t`Pass to downstream nodes only`,
            selectedId: deliverToCanvas ? "canvas" : "downstream",
            choices: DESTINATION_OPTIONS.map((d) => ({ id: d.id, label: i18n._(d.label) })),
            onSelect: (id) =>
              onUpdateNode({
                config: { ...node.config, deliverToCanvas: id === "canvas" },
              }),
          })}
        </div>

        {/* SECTION 2: Prompt Input Box */}
        <div
          onMouseDown={stopCanvasInteraction}
          className="nodrag flex flex-col gap-1.5 rounded-[16px] border border-border/80 bg-background p-2.5"
        >
          <textarea
            ref={promptRef}
            rows={3}
            disabled={lockedView}
            aria-label={t`Output generation prompt`}
            value={promptText}
            onChange={(e) => {
              const nextCfg: Record<string, unknown> = {
                ...node.config,
                prompt: e.target.value,
              };
              delete nextCfg.requirements;
              onUpdateNode({ config: nextCfg });
            }}
            placeholder={i18n._(currentSpec.placeholder)}
            className="w-full resize-none bg-transparent text-body-sm leading-[1.6] text-foreground placeholder:text-faint-foreground focus:outline-none disabled:cursor-not-allowed disabled:opacity-75"
          />
          <div className="flex items-center justify-between border-t border-border/60 pt-1.5">
            <button
              type="button"
              disabled={lockedView}
              onClick={() => {
                const next = `${promptText}${promptText && !promptText.endsWith(" ") ? " " : ""}{{input}} `;
                const nextCfg: Record<string, unknown> = {
                  ...node.config,
                  prompt: next,
                };
                delete nextCfg.requirements;
                onUpdateNode({ config: nextCfg });
                setTimeout(() => promptRef.current?.focus(), 0);
              }}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-label font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-60"
            >
              <AtSign className="size-3" />
              <span>{t`Reference upstream input`}</span>
            </button>
            <span className="font-mono text-label text-muted-foreground">
              {t`${promptText.length} chars`}
            </span>
          </div>
        </div>

        {/* Result Preview / Error */}
        {scopedOutputImageUrl ? (
          modality === "video" || /\.(mp4|webm|mov)(\?|$)/i.test(scopedOutputImageUrl) ? (
            <div
              onMouseDown={stopCanvasInteraction}
              className="nodrag overflow-hidden rounded-[14px] border border-border bg-background"
            >
              <video
                src={scopedOutputImageUrl}
                controls
                playsInline
                className="h-44 w-full object-cover"
              />
            </div>
          ) : (
            <div
              onMouseDown={stopCanvasInteraction}
              onClick={() => onPreviewImage?.(scopedOutputImageUrl, node.title)}
              title={t`Click to preview`}
              className="nodrag cursor-pointer overflow-hidden rounded-[14px] border border-border bg-background"
            >
              <img
                src={scopedOutputImageUrl}
                alt={node.title}
                className="h-44 w-full object-cover"
              />
            </div>
          )
        ) : stepRun?.outputText ? (
          <div className="rounded-[12px] bg-success/10 px-3 py-2 text-label text-success line-clamp-2">
            {stepRun.outputText}
          </div>
        ) : null}

        {stepRun?.status === "succeeded" && stepRun.outputCanvasCardId && onOpenCanvasCard ? (
          <button
            type="button"
            onMouseDown={stopCanvasInteraction}
            onClick={() => onOpenCanvasCard(stepRun.outputCanvasCardId!)}
            className="nodrag flex w-full items-center justify-center gap-1.5 rounded-lg border border-border/80 bg-background/80 px-3 py-1.5 text-label font-medium text-foreground transition-colors hover:bg-muted"
          >
            <span>{t`Created on canvas · View on Canvas ↗`}</span>
          </button>
        ) : null}

        {stepRun?.status === "failed" && stepRun.error && (
          <div className="rounded-[12px] bg-destructive/15 px-3 py-2 text-label text-destructive">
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
          className="nodrag flex w-full items-center justify-center gap-1.5 rounded-full bg-primary py-2.5 text-body font-medium text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.12)] transition-all duration-120 hover:bg-primary-hover active:scale-[0.99] disabled:opacity-50"
        >
          {isRunningWorkflow ? (
            <LoaderCircle className="size-4 animate-spin" />
          ) : (
            <>
              <span>{i18n._(currentSpec.cta)}</span>
              <Play className="size-3.5 fill-current" />
            </>
          )}
        </button>
      </article>
    </div>
  );
}
