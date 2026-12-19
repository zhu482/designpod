"use client";

import {
  downloadBlobDocument,
  downloadTextDocument,
  printMarkdownDocument,
  sanitizeDocumentFileName,
} from "@designpod/canvas-contracts";
import { Check, Download, Loader2 } from "lucide-react";
import React from "react";
import { useCanvasLocale } from "../platform/canvas-locale";

export interface CanvasExportOption {
  readonly id: string;
  readonly label: string;
  readonly icon?: React.ReactNode;
  readonly disabled?: boolean;
  readonly onSelect: () => void | Promise<void>;
}

/** Sanitizes an artifact title into a safe cross-platform download filename stem. */
export const sanitizeExportFileName = sanitizeDocumentFileName;

/** Triggers a reliable client-side Blob file download with automatic ObjectURL cleanup. */
export const triggerBlobDownload = downloadBlobDocument;

/** Triggers a UTF-8 text/markdown/HTML file download. */
export const triggerTextDownload = downloadTextDocument;

/** Prints a Markdown document cleanly to PDF via the shared hidden print iframe utility. */
export const printMarkdownAsPdf = printMarkdownDocument;

/** Formats a canvas storyboard plan into a clean Markdown shot list for export. */
export function formatStoryboardAsMarkdown(
  title: string,
  plan: {
    readonly summary?: string;
    readonly aspectRatio?: string;
    readonly visualStyle?: string;
    readonly assets?: ReadonlyArray<{
      readonly kind?: string;
      readonly name?: string;
      readonly description?: string;
    }>;
    readonly shots: ReadonlyArray<{
      readonly number?: number;
      readonly title?: string;
      readonly summary?: string;
      readonly description?: string;
      readonly visualPrompt?: string;
      readonly finalPrompt?: string;
      readonly videoPrompt?: string;
      readonly dialogue?: string;
      readonly lighting?: string;
      readonly sound?: string;
      readonly duration?: string | number;
      readonly durationSec?: number;
      readonly shotSize?: string;
      readonly camera?: string;
      readonly cameraMovement?: string;
    }>;
  },
): string {
  const lines: string[] = [`# ${title.trim() || "Storyboard"}`];
  const headerMeta = [
    plan.aspectRatio?.trim() ? `Aspect Ratio: ${plan.aspectRatio.trim()}` : "",
    plan.visualStyle?.trim() ? `Visual Style: ${plan.visualStyle.trim()}` : "",
  ].filter(Boolean);
  if (headerMeta.length > 0) {
    lines.push("", headerMeta.join(" | "));
  }
  if (plan.summary?.trim()) {
    lines.push("", plan.summary.trim());
  }
  if (Array.isArray(plan.assets) && plan.assets.length > 0) {
    const assetLines = plan.assets
      .filter((asset) => asset?.name?.trim())
      .map((asset) => {
        const tag = asset.kind === "scene" ? "Scene" : "Character";
        const desc = asset.description?.trim() ? `: ${asset.description.trim()}` : "";
        return `- [${tag}] ${asset.name!.trim()}${desc}`;
      });
    if (assetLines.length > 0) {
      lines.push("", "## Assets", ...assetLines);
    }
  }
  plan.shots.forEach((shot, index) => {
    const num = shot.number ?? index + 1;
    const heading = shot.title?.trim() ? `## Shot ${num} · ${shot.title.trim()}` : `## Shot ${num}`;
    lines.push("", heading);
    const durationValue =
      shot.duration ??
      (typeof shot.durationSec === "number" && shot.durationSec > 0
        ? `${shot.durationSec}s`
        : undefined);
    const cameraValue = shot.cameraMovement?.trim() || shot.camera?.trim();
    const meta = [
      durationValue ? `Duration: ${durationValue}` : "",
      shot.shotSize?.trim() ? `Framing: ${shot.shotSize.trim()}` : "",
      cameraValue ? `Camera: ${cameraValue}` : "",
    ].filter(Boolean);
    if (meta.length > 0) lines.push(`- ${meta.join(" | ")}`);
    const desc = shot.description?.trim() || shot.summary?.trim();
    if (desc) lines.push(`- Description: ${desc}`);
    const prompt = shot.finalPrompt?.trim() || shot.visualPrompt?.trim();
    if (prompt) lines.push(`- Visual Prompt: ${prompt}`);
    if (shot.videoPrompt?.trim()) lines.push(`- Motion: ${shot.videoPrompt.trim()}`);
    if (shot.lighting?.trim()) lines.push(`- Lighting: ${shot.lighting.trim()}`);
    if (shot.sound?.trim()) lines.push(`- Sound: ${shot.sound.trim()}`);
    if (shot.dialogue?.trim()) lines.push(`- Dialogue: ${shot.dialogue.trim()}`);
  });
  lines.push("");
  return lines.join("\n");
}

/**
 * Unified top-toolbar Download / Export button for every canvas artifact card:
 * - Single-format artifact (`onDownload`): 1-click immediate download.
 * - Multi-format artifact (`options`): opens a lightweight floating menu matching `CanvasCardMoreMenu`.
 * - Never renders when neither `onDownload` nor non-empty `options` is provided.
 */
export function CanvasExportButton({
  onDownload,
  options,
  tooltip,
  ariaLabel,
  disabled = false,
  className = "",
  align = "right",
  testId = "canvas-card-export-btn",
}: {
  onDownload?: (() => void | Promise<void>) | undefined;
  options?: readonly CanvasExportOption[] | undefined;
  tooltip?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  align?: "left" | "right";
  testId?: string;
}) {
  const isEn = useCanvasLocale() === "en";
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState(false);
  const [status, setStatus] = React.useState("");
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const busyRef = React.useRef(false);
  const resetTimerRef = React.useRef<number | undefined>(undefined);

  React.useEffect(
    () => () => {
      if (resetTimerRef.current !== undefined) window.clearTimeout(resetTimerRef.current);
    },
    [],
  );

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const validOptions = options?.filter(Boolean) ?? [];
  const isMenuMode = validOptions.length > 0;
  if (!isMenuMode && !onDownload) return null;

  const defaultLabel = isMenuMode
    ? isEn
      ? "Download / Export"
      : "下载 / 导出"
    : isEn
      ? "Download"
      : "下载";
  const resolvedTooltip = status || tooltip || defaultLabel;
  const resolvedAriaLabel = ariaLabel || tooltip || defaultLabel;

  const runAction = async (fn: () => void | Promise<void>) => {
    if (busyRef.current || busy) return;
    busyRef.current = true;
    setBusy(true);
    setDone(false);
    setStatus("");
    try {
      await fn();
      setDone(true);
      setStatus(isEn ? "Exported" : "已开始下载");
      if (resetTimerRef.current !== undefined) window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = window.setTimeout(() => {
        setDone(false);
        setStatus("");
      }, 1600);
    } catch (error) {
      setStatus(
        error instanceof Error && error.message
          ? error.message
          : isEn
            ? "Export failed"
            : "导出失败",
      );
      if (resetTimerRef.current !== undefined) window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = window.setTimeout(() => setStatus(""), 2400);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const iconNode = busy ? (
    <Loader2 size={15} strokeWidth={1.75} className="animate-spin" aria-hidden="true" />
  ) : done ? (
    <Check
      size={15}
      strokeWidth={2}
      style={{ color: "var(--status-success, #16a34a)" }}
      aria-hidden="true"
    />
  ) : (
    <Download size={15} strokeWidth={1.75} aria-hidden="true" />
  );

  if (!isMenuMode) {
    return (
      <>
        <button
          type="button"
          className={`loom-card-more-trigger loom-tooltip ${className}`}
          data-testid={testId}
          data-tooltip={resolvedTooltip}
          aria-label={resolvedAriaLabel}
          aria-busy={busy || undefined}
          disabled={disabled || busy}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            if (onDownload) void runAction(onDownload);
          }}
        >
          {iconNode}
        </button>
        <span className="sr-only" role="status">
          {status}
        </span>
      </>
    );
  }

  return (
    <div
      ref={wrapRef}
      className="loom-card-more-wrap nodrag nopan"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className={`loom-card-more-trigger loom-tooltip ${className}${open ? " is-open" : ""}`}
        data-testid={testId}
        data-tooltip={open ? undefined : resolvedTooltip}
        aria-label={resolvedAriaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-busy={busy || undefined}
        disabled={disabled || busy}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((prev) => !prev);
        }}
      >
        {iconNode}
      </button>
      {open ? (
        <div
          role="menu"
          aria-label={resolvedAriaLabel}
          className={`loom-card-more-menu${align === "left" ? " is-left" : ""}`}
        >
          {validOptions.map((option) => (
            <button
              key={option.id}
              type="button"
              role="menuitem"
              data-testid={`${testId}-option-${option.id}`}
              disabled={option.disabled || busy}
              className="loom-card-more-item"
              onClick={(event) => {
                event.stopPropagation();
                setOpen(false);
                void runAction(option.onSelect);
              }}
            >
              <span className="loom-card-more-item-left">
                {option.icon}
                <span>{option.label}</span>
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <span className="sr-only" role="status">
        {status}
      </span>
    </div>
  );
}
