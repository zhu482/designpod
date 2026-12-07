import { useLingui } from "@lingui/react/macro";
import { Spinner } from "@opendesignbot/ui-web";
import { ArrowUpRight, Check, Copy, ImageOff, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { LoomCuratedSkill } from "../../../lib/loom/loom-marketplace-catalog";

export function SkillPreviewPlaceholder({
  skill,
  compact = false,
}: {
  skill: Pick<LoomCuratedSkill, "title" | "spec" | "slug" | "sourceRepo">;
  compact?: boolean;
}) {
  const { t } = useLingui();
  return (
    <div
      data-testid={`skill-preview-placeholder-${skill.slug}`}
      className={`relative flex h-full w-full flex-col items-center justify-center gap-2 bg-muted/35 bg-[radial-gradient(color-mix(in_srgb,var(--muted-foreground)_18%,transparent)_1px,transparent_1px)] bg-[length:16px_16px] text-center ${
        compact ? "px-4 py-5" : "px-8 py-10"
      }`}
    >
      <div className="flex size-10 items-center justify-center rounded-2xl border border-border/60 bg-card/90 text-muted-foreground/80 shadow-2xs">
        <ImageOff className="size-[18px]" aria-hidden="true" />
      </div>
      <div className="flex flex-col items-center gap-0.5">
        <span
          className={`font-medium text-foreground/80 ${compact ? "text-body-sm" : "text-body"}`}
        >
          {t`Preview coming soon`}
        </span>
        <span className="font-mono text-caption text-muted-foreground">{skill.spec}</span>
      </div>
    </div>
  );
}

export function MotionCurveVisualizer({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`relative flex h-full w-full items-center justify-center bg-muted/40 bg-[radial-gradient(color-mix(in_srgb,var(--muted-foreground)_24%,transparent)_1px,transparent_1px)] bg-[length:16px_16px] ${
        compact ? "p-5" : "p-8"
      }`}
    >
      <svg
        viewBox="0 0 280 150"
        className={compact ? "h-full w-full max-w-[260px]" : "h-full w-full max-w-[440px]"}
        aria-hidden="true"
      >
        <line x1="28" y1="122" x2="252" y2="122" className="stroke-border" strokeWidth="1.5" />
        <line x1="28" y1="28" x2="28" y2="122" className="stroke-border" strokeWidth="1.5" />
        <line
          x1="28"
          y1="122"
          x2="104"
          y2="34"
          className="stroke-purple-300 dark:stroke-purple-400/75"
          strokeWidth="1.5"
          strokeDasharray="4 3"
        />
        <line
          x1="252"
          y1="28"
          x2="180"
          y2="28"
          className="stroke-orange-300 dark:stroke-orange-400/75"
          strokeWidth="1.5"
          strokeDasharray="4 3"
        />
        <path
          d="M 28 122 C 104 34, 180 28, 252 28"
          fill="none"
          className="stroke-foreground"
          strokeWidth={compact ? "2.6" : "3"}
          strokeLinecap="round"
        />
        <circle
          cx="104"
          cy="34"
          r="5"
          className="fill-purple-200 stroke-foreground dark:fill-purple-400"
          strokeWidth="1.5"
        />
        <circle
          cx="180"
          cy="28"
          r="5"
          className="fill-orange-200 stroke-foreground dark:fill-orange-400"
          strokeWidth="1.5"
        />
        <circle cx="28" cy="122" r="4" className="fill-foreground" />
        <circle cx="252" cy="28" r="4" className="fill-foreground" />
      </svg>
      <span className="pointer-events-none absolute right-3 bottom-2.5 rounded-full border border-border/60 bg-card/90 px-2.5 py-0.5 font-mono text-caption text-muted-foreground tabular-nums backdrop-blur-xs">
        cubic-bezier(0.2, 0, 0, 1) · 240ms
      </span>
    </div>
  );
}

export function LoomSkillPreviewModal({
  skill,
  installed,
  busy = false,
  onClose,
  onToggleEnable,
  onTryOnCanvas,
}: {
  skill: LoomCuratedSkill | null;
  installed: boolean;
  busy?: boolean;
  onClose: () => void;
  onToggleEnable: (skill: LoomCuratedSkill) => void;
  onTryOnCanvas?: (payload: { skill: LoomCuratedSkill; prompt: string }) => void;
}) {
  const { t } = useLingui();
  const [presetIdx, setPresetIdx] = useState(0);
  const [galleryIdx, setGalleryIdx] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setPresetIdx(0);
    setGalleryIdx(0);
    setCopied(false);
  }, [skill?.id]);

  useEffect(() => {
    if (!skill) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [skill, onClose]);

  if (!skill || typeof document === "undefined") return null;

  const gallery =
    skill.previewGallery && skill.previewGallery.length > 0
      ? skill.previewGallery
      : skill.previewImage
        ? [skill.previewImage]
        : [];
  const activePreviewSrc = gallery[galleryIdx] ?? gallery[0];
  const activePreset = skill.samplePrompts[presetIdx] ?? skill.samplePrompts[0];
  const promptText = activePreset?.prompt ?? skill.description;

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(promptText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return createPortal(
    <div
      data-testid="skill-preview-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="loom-skill-preview-title"
      className="fixed inset-0 z-[var(--z-modal,60)] flex items-center justify-center bg-black/25 p-4 backdrop-blur-xs"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div
        role="document"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        className="flex w-full max-w-[680px] flex-col gap-5 rounded-[16px] border border-border/80 bg-dialog p-6 shadow-[0_18px_40px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)] dark:shadow-[0_18px_40px_rgba(0,0,0,0.45)]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-secondary px-2.5 py-0.5 text-label font-medium text-muted-foreground">
                {skill.categoryLabel}
              </span>
              <span className="font-mono text-label text-muted-foreground tabular-nums">
                {skill.spec}
              </span>
              {skill.sourceRepo ? (
                <span className="rounded-full border border-border/60 bg-background px-2 py-0.5 font-mono text-caption text-muted-foreground">
                  {skill.sourceRepo}
                  {skill.license ? ` · ${skill.license}` : ""}
                </span>
              ) : null}
            </div>
            <h2
              id="loom-skill-preview-title"
              className="truncate text-[18px] leading-[24px] font-semibold tracking-[-0.27px] text-foreground"
            >
              {skill.title}
            </h2>
          </div>

          <button
            type="button"
            aria-label={t`Close preview`}
            onClick={onClose}
            className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-muted hover:text-foreground"
          >
            <X className="size-[18px]" strokeWidth={1.75} />
          </button>
        </div>

        {/* Large Preview Stage */}
        <div className="flex flex-col gap-2.5">
          <div className="relative aspect-[16/9] w-full overflow-hidden rounded-2xl border border-border/60 bg-background">
            {skill.previewKind === "motion-curve" ? (
              <MotionCurveVisualizer />
            ) : activePreviewSrc ? (
              <img
                src={activePreviewSrc}
                alt={t`${skill.title} preview ${galleryIdx + 1}`}
                className="h-full w-full object-contain bg-muted/25"
              />
            ) : (
              <SkillPreviewPlaceholder skill={skill} />
            )}
          </div>
          {gallery.length > 1 ? (
            <div
              className="flex items-center gap-2 overflow-x-auto pb-0.5"
              aria-label={t`Switch preview image`}
            >
              {gallery.map((src, idx) => {
                const active = idx === galleryIdx;
                const slideNumber = idx + 1;
                return (
                  <button
                    key={src}
                    type="button"
                    onClick={() => setGalleryIdx(idx)}
                    aria-label={t`View preview ${slideNumber}`}
                    className={`relative h-12 w-20 shrink-0 overflow-hidden rounded-lg border transition-all duration-120 ${
                      active
                        ? "border-foreground ring-1 ring-foreground/40"
                        : "border-border/60 opacity-70 hover:opacity-100"
                    }`}
                  >
                    <img
                      src={src}
                      alt={t`${skill.title} thumbnail ${slideNumber}`}
                      className="h-full w-full object-cover"
                    />
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Style Preset Switcher & Sample Prompt */}
        <div className="flex flex-col gap-3 rounded-2xl bg-background/90 p-4 dark:bg-secondary/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-label font-medium text-foreground">{t`Sample Prompts & Style Presets`}</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {skill.samplePrompts.map((preset, idx) => {
                const active = idx === presetIdx;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    data-testid={`skill-preset-${idx}`}
                    onClick={() => setPresetIdx(idx)}
                    className={`rounded-full px-2.5 py-1 text-label font-medium transition-colors duration-120 ${
                      active
                        ? "bg-primary text-primary-foreground"
                        : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
              <button
                type="button"
                aria-label={t`Copy sample prompt`}
                onClick={() => void handleCopyPrompt()}
                className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-card px-2.5 py-1 text-label font-medium text-muted-foreground transition-colors duration-120 hover:text-foreground"
              >
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                <span>{copied ? t`Copied` : t`Copy`}</span>
              </button>
            </div>
          </div>
          <p
            data-testid="skill-preview-prompt"
            className="text-body-sm leading-[20px] text-muted-foreground"
          >
            {`"${promptText}"`}
          </p>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <span className="text-label font-medium text-muted-foreground">{skill.compatLabel}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="skill-modal-enable-btn"
              disabled={busy}
              onClick={() => onToggleEnable(skill)}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-label font-medium transition-colors duration-120 disabled:opacity-60 ${
                installed
                  ? "border border-border/70 bg-secondary text-foreground hover:bg-accent"
                  : "border border-border bg-card text-foreground hover:bg-secondary"
              }`}
            >
              {busy ? (
                <Spinner className="size-3.5" />
              ) : installed ? (
                <Check className="size-3.5" />
              ) : (
                <Plus className="size-3.5" />
              )}
              <span>{busy ? t`Working…` : installed ? t`Installed` : t`Install`}</span>
            </button>
            {onTryOnCanvas ? (
              <button
                type="button"
                data-testid="skill-modal-try-btn"
                onClick={() => {
                  onTryOnCanvas({ skill, prompt: promptText });
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-label font-medium text-primary-foreground shadow-2xs transition-opacity duration-120 hover:opacity-90 dark:shadow-none"
              >
                <span>{t`Use`}</span>
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
