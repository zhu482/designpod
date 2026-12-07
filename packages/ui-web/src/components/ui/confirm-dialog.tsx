import { X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./alert-dialog.js";

export type ConfirmDialogProps = {
  open?: boolean;
  onCancel: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  error?: ReactNode;
  confirmLabel: ReactNode;
  cancelLabel?: ReactNode;
  onConfirm: () => void;
  busy?: boolean;
  confirmDisabled?: boolean;
  variant?: "destructive" | "default";
};

const CANCEL_BUTTON_CLASS =
  "h-auto rounded-full border border-border bg-dialog px-4 py-1.5 text-[13px] leading-[18px] font-medium text-foreground transition-colors hover:bg-muted/70";
const DESTRUCTIVE_ACTION_CLASS =
  "h-auto rounded-full border-transparent bg-[#BA1A1A] px-4 py-1.5 text-[13px] leading-[18px] font-medium text-white transition-opacity hover:bg-[#BA1A1A] hover:opacity-90 dark:bg-[#FFB4AB] dark:text-[#690005] dark:hover:bg-[#FFB4AB] dark:hover:opacity-90";
const DEFAULT_ACTION_CLASS =
  "h-auto rounded-full border-transparent bg-primary px-4 py-1.5 text-[13px] leading-[18px] font-medium text-primary-foreground transition-opacity hover:opacity-90";

/**
 * Shared confirmation dialog matching Loom's unified editorial dialog style.
 * While `busy`, both buttons and the close button are disabled and the dialog cannot be dismissed.
 */
export function ConfirmDialog({
  open = true,
  onCancel,
  title,
  description,
  children,
  error,
  confirmLabel,
  cancelLabel = "Cancel",
  onConfirm,
  busy = false,
  confirmDisabled = false,
  variant = "destructive",
}: ConfirmDialogProps) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <div className="flex items-start justify-between gap-3">
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <button
              type="button"
              aria-label={
                typeof document !== "undefined" &&
                (document.documentElement.lang || "").toLowerCase().startsWith("zh")
                  ? "关闭弹窗"
                  : "Close dialog"
              }
              disabled={busy}
              onClick={onCancel}
              className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
            >
              <X className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
          {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        {children}
        {error ? (
          <p role="alert" className="text-[13px] leading-[18px] text-[#BA1A1A] dark:text-[#FFB4AB]">
            {error}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy} className={CANCEL_BUTTON_CLASS}>
            {cancelLabel}
          </AlertDialogCancel>
          <AlertDialogAction
            variant={variant}
            disabled={busy || confirmDisabled}
            onClick={onConfirm}
            className={variant === "destructive" ? DESTRUCTIVE_ACTION_CLASS : DEFAULT_ACTION_CLASS}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export type ConfirmOptions = {
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: ReactNode;
  cancelLabel?: ReactNode;
  variant?: "destructive" | "default";
};

/**
 * Imperative confirmation hook backed by `<ConfirmDialog />`.
 * Render `dialog` once inside the component tree and `await confirm(...)` before destructive work.
 */
export function useConfirm(defaultCancelLabel: ReactNode = "Cancel") {
  const [request, setRequest] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((confirmed: boolean) => void) | null>(null);

  const settle = useCallback((confirmed: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setRequest(null);
    resolve?.(confirmed);
  }, []);

  useEffect(() => {
    return () => {
      const resolve = resolverRef.current;
      resolverRef.current = null;
      resolve?.(false);
    };
  }, []);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    const prev = resolverRef.current;
    resolverRef.current = null;
    prev?.(false);
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setRequest(options);
    });
  }, []);

  const dialog = request ? (
    <ConfirmDialog
      open
      title={request.title}
      description={request.description}
      confirmLabel={request.confirmLabel}
      cancelLabel={request.cancelLabel ?? defaultCancelLabel}
      variant={request.variant ?? "destructive"}
      onCancel={() => settle(false)}
      onConfirm={() => settle(true)}
    />
  ) : null;

  return { confirm, dialog };
}
