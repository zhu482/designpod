import { t as coreT } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { cn } from "@opendesignbot/ui-web";
import {
  AlertCircle,
  ArrowRight,
  Check,
  FileText,
  Globe,
  Layers,
  Loader2,
  LocateFixed,
  MessageCircle,
  Network,
  Palette,
  Sparkles,
  Workflow,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

export type ChatEntityKind =
  | "skill"
  | "command"
  | "mcp"
  | "canvas"
  | "design-system"
  | "workflow"
  | "file"
  | "focus"
  | "side"
  | "selection"
  | "figma"
  | "web"
  | "tool";

export type ChatEntityPillSurface = "composer" | "message-top" | "receipt" | "step-badge";
export type ChatEntityPillState = "default" | "running" | "error";

export function entityPrefixLabel(kind: ChatEntityKind): string | undefined {
  switch (kind) {
    case "skill":
      return coreT`Skill`;
    case "command":
      return coreT`Command`;
    case "mcp":
      return "MCP";
    case "canvas":
      return coreT`Canvas`;
    case "design-system":
      return coreT`Design System`;
    case "workflow":
      return coreT`Workflow`;
    case "file":
      return coreT`Library`;
    case "selection":
      return coreT`Selection`;
    case "figma":
      return "Figma";
    case "web":
      return coreT`Web`;
    default:
      return undefined;
  }
}

export function ChatEntityIcon({
  kind,
  size = 14,
  className,
}: {
  kind: ChatEntityKind;
  size?: number;
  className?: string;
}) {
  const iconClass = cn("shrink-0 text-muted-foreground", className);
  switch (kind) {
    case "skill":
      return <Sparkles size={size} strokeWidth={1.5} className={iconClass} aria-hidden="true" />;
    case "command":
      return <Zap size={size} strokeWidth={1.5} className={iconClass} aria-hidden="true" />;
    case "mcp":
      return <Network size={size} strokeWidth={1.5} className={iconClass} aria-hidden="true" />;
    case "canvas":
    case "web":
    case "selection":
      return <Globe size={size} strokeWidth={1.5} className={iconClass} aria-hidden="true" />;
    case "design-system":
      return <Palette size={size} strokeWidth={1.5} className={iconClass} aria-hidden="true" />;
    case "workflow":
      return <Workflow size={size} strokeWidth={1.5} className={iconClass} aria-hidden="true" />;
    case "file":
      return <FileText size={size} strokeWidth={1.5} className={iconClass} aria-hidden="true" />;
    case "focus":
    case "figma":
      return <Layers size={size} strokeWidth={1.5} className={iconClass} aria-hidden="true" />;
    case "side":
      return <MessageCircle size={size} strokeWidth={1.5} className={iconClass} aria-hidden="true" />;
    default:
      return <Wrench size={size} strokeWidth={1.5} className={iconClass} aria-hidden="true" />;
  }
}

export function ReceiptLeadingIcon({
  state,
  actionIcon = "check",
  size = 13,
}: {
  state: ChatEntityPillState;
  actionIcon?: "check" | "locate" | "arrow" | "side";
  size?: number;
}) {
  if (state === "running") {
    return (
      <Loader2
        size={size}
        strokeWidth={1.75}
        className="shrink-0 animate-spin text-foreground"
        aria-hidden="true"
      />
    );
  }
  if (state === "error") {
    return (
      <AlertCircle
        size={size}
        strokeWidth={1.75}
        className="shrink-0 text-destructive"
        aria-hidden="true"
      />
    );
  }
  if (actionIcon === "locate") {
    return (
      <LocateFixed size={size} strokeWidth={1.6} className="shrink-0 text-foreground" aria-hidden="true" />
    );
  }
  if (actionIcon === "arrow") {
    return (
      <ArrowRight size={size} strokeWidth={1.6} className="shrink-0 text-foreground" aria-hidden="true" />
    );
  }
  if (actionIcon === "side") {
    return (
      <MessageCircle
        size={size}
        strokeWidth={1.5}
        className="shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
    );
  }
  return <Check size={size} strokeWidth={1.75} className="shrink-0 text-foreground" aria-hidden="true" />;
}

export interface ChatEntityPillProps extends Omit<ComponentProps<"span">, "prefix"> {
  kind: ChatEntityKind;
  surface: ChatEntityPillSurface;
  label: string;
  /** Optional muted category prefix (e.g. `Skill`, `MCP`, `Design System`). */
  prefix?: string;
  /** Optional secondary monospace metadata (e.g. file size `420KB`). */
  meta?: string;
  /** Override leading icon when needed. */
  icon?: ReactNode;
  state?: ChatEntityPillState;
  receiptIcon?: "check" | "locate" | "arrow" | "side";
  /** Elevated white chip surface when placed on tinted rows (e.g. failed step row). */
  elevated?: boolean;
  removeLabel?: string;
  onRemove?: () => void;
}

/**
 * Unified Ethereal Mist & Obsidian monochrome entity pill shared across:
 * - composer top tray (`composer`)
 * - user message context strip (`message-top`)
 * - AI reply execution receipt strip (`receipt`)
 * - tool step category badges (`step-badge`)
 */
export function ChatEntityPill({
  kind,
  surface,
  label,
  prefix,
  meta,
  icon,
  state = "default",
  receiptIcon = "check",
  elevated = false,
  removeLabel,
  onRemove,
  className,
  ...props
}: ChatEntityPillProps) {
  const { t } = useLingui();
  const isFileShape = kind === "file" && (surface === "composer" || surface === "message-top");
  const radiusClass = isFileShape ? "rounded-[12px]" : "rounded-full";

  const surfaceClass =
    surface === "message-top"
      ? "border border-border/80 bg-white text-foreground shadow-[0_1px_2px_rgba(20,21,24,0.04)] px-2.5 py-1 text-[12px] font-medium leading-4 dark:bg-card"
      : surface === "composer"
        ? "border border-border/80 bg-[#F5F5F7] text-foreground px-2.5 py-1 text-[12px] font-medium leading-4 dark:bg-muted/80"
        : surface === "step-badge"
          ? cn(
              "border border-border/80 px-2 py-0.5 text-[11px] font-medium leading-4 text-foreground",
              elevated ? "bg-white dark:bg-card" : "bg-[#F5F5F7] dark:bg-muted/75",
            )
          : state === "error"
            ? "border border-destructive/25 bg-destructive/10 px-2.5 py-1 text-[12px] font-medium leading-4 text-destructive"
            : "border border-border/80 bg-[#F5F5F7] text-foreground px-2.5 py-1 text-[12px] font-medium leading-4 dark:bg-muted/80";

  const leading =
    icon !== undefined ? (
      icon
    ) : surface === "receipt" ? (
      <ReceiptLeadingIcon state={state} actionIcon={receiptIcon} size={13} />
    ) : (
      <ChatEntityIcon
        kind={kind}
        size={surface === "step-badge" ? 12 : surface === "composer" ? 14 : 13}
      />
    );

  const isMonoPrefix = prefix === "MCP";

  return (
    <span
      {...props}
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 whitespace-nowrap",
        radiusClass,
        surfaceClass,
        className,
      )}
    >
      {leading}
      {prefix ? (
        <span
          className={cn(
            "shrink-0 text-muted-foreground",
            isMonoPrefix && "font-mono text-[11px]",
          )}
        >
          {prefix}
        </span>
      ) : null}
      <span dir="auto" className="truncate">
        {label}
      </span>
      {meta ? (
        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
          {meta}
        </span>
      ) : null}
      {onRemove ? (
        <button
          type="button"
          aria-label={removeLabel ?? t`Remove ${label}`}
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
          className="ml-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
        >
          <X size={11} strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : null}
    </span>
  );
}
