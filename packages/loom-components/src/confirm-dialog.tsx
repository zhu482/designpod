import { X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";

import styles from "./confirm-dialog.module.css";

function isZhLocale(locale?: string | null): boolean {
  return locale == null || locale === "" || locale.toLowerCase().startsWith("zh");
}

export interface ConfirmDialogProps {
  open?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: ReactNode;
  cancelLabel?: ReactNode;
  busy?: boolean;
  variant?: "destructive" | "default";
  locale?: string | null;
}

export function ConfirmDialog({
  open = true,
  onCancel,
  onConfirm,
  title,
  description,
  confirmLabel,
  cancelLabel,
  busy = false,
  variant = "destructive",
  locale,
}: ConfirmDialogProps) {
  const zh = isZhLocale(locale);
  const resolvedCancelLabel = cancelLabel ?? (zh ? "取消" : "Cancel");
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!open || busy) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [busy, onCancel, open]);

  if (!open) return null;

  return (
    <div className={styles.backdrop} role="presentation" onClick={busy ? undefined : onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        className={styles.card}
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          <button
            type="button"
            aria-label={zh ? "关闭弹窗" : "Close dialog"}
            disabled={busy}
            onClick={onCancel}
            className={styles.closeBtn}
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        {description ? (
          <p id={descId} className={styles.description}>
            {description}
          </p>
        ) : null}

        <div className={styles.footer}>
          <button type="button" disabled={busy} onClick={onCancel} className={styles.cancelBtn}>
            {resolvedCancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`${styles.confirmBtn} ${
              variant === "destructive" ? styles.confirmDestructive : styles.confirmDefault
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export interface ConfirmOptions {
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: ReactNode;
  cancelLabel?: ReactNode;
  variant?: "destructive" | "default";
  locale?: string | null;
}

export function useConfirm(defaultCancelLabel?: ReactNode, locale?: string | null) {
  const resolvedDefaultCancelLabel = defaultCancelLabel ?? (isZhLocale(locale) ? "取消" : "Cancel");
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
      cancelLabel={request.cancelLabel ?? resolvedDefaultCancelLabel}
      variant={request.variant ?? "destructive"}
      locale={request.locale ?? locale}
      onCancel={() => settle(false)}
      onConfirm={() => settle(true)}
    />
  ) : null;

  return { confirm, dialog };
}
