import { Layers, LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";

export function GalleryCardTopActions({
  children,
  forceVisible = false,
}: {
  readonly children: ReactNode;
  readonly forceVisible?: boolean;
}) {
  return (
    <div
      className={`pointer-events-none absolute top-2.5 right-2.5 z-10 flex items-center gap-1.5 transition-opacity duration-150 ${
        forceVisible
          ? "opacity-100"
          : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
      }`}
    >
      {children}
    </div>
  );
}

export function GalleryCardIconButton({
  title,
  ariaLabel,
  disabled = false,
  tone = "default",
  onClick,
  children,
}: {
  readonly title: string;
  readonly ariaLabel: string;
  readonly disabled?: boolean;
  readonly tone?: "default" | "danger";
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  const hoverTone =
    tone === "danger"
      ? "hover:bg-destructive hover:scale-105"
      : "hover:bg-white hover:text-neutral-950 hover:ring-black/10 hover:scale-105";
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`pointer-events-auto flex size-7 items-center justify-center rounded-full bg-neutral-950/78 text-white shadow-[0_2px_8px_rgba(0,0,0,0.2)] ring-1 ring-white/15 backdrop-blur-md transition-all duration-150 active:scale-95 disabled:opacity-55 ${hoverTone}`}
    >
      {children}
    </button>
  );
}

export function GalleryCardBottomAction({
  label,
  title,
  ariaLabel,
  icon,
  loading = false,
  disabled = false,
  forceVisible = false,
  onClick,
}: {
  readonly label: string;
  readonly title?: string;
  readonly ariaLabel?: string;
  readonly icon?: ReactNode;
  readonly loading?: boolean;
  readonly disabled?: boolean;
  readonly forceVisible?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <div
      className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-center bg-gradient-to-t from-black/55 via-black/20 to-transparent px-3 pt-10 pb-5 transition-opacity duration-150 ${
        forceVisible || loading
          ? "opacity-100"
          : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
      }`}
    >
      <button
        type="button"
        disabled={disabled || loading}
        title={title ?? label}
        aria-label={ariaLabel ?? label}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        className="pointer-events-auto inline-flex h-8 min-w-[136px] items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-neutral-950/90 px-5 text-label font-medium text-white shadow-[0_4px_14px_rgba(0,0,0,0.24)] ring-1 ring-white/15 backdrop-blur-md transition-all duration-150 hover:-translate-y-0.5 hover:bg-white hover:text-neutral-950 hover:shadow-[0_8px_22px_rgba(0,0,0,0.28)] hover:ring-black/10 active:translate-y-0 active:scale-[0.98] disabled:opacity-60"
      >
        {loading ? (
          <LoaderCircle className="size-3.5 animate-spin" />
        ) : (
          (icon ?? <Layers className="size-3.5" />)
        )}
        <span>{label}</span>
      </button>
    </div>
  );
}
