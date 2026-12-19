import { Button } from "@designpod/canvas-components";
import { Check, Copy } from "lucide-react";
import React from "react";
import { createRoot, type Root } from "react-dom/client";

export interface LoomPanelMountHandle<TProps> {
  update: (nextProps: TProps) => void;
  unmount: () => void;
}

export function createReactPanelMount<TProps extends object>(
  Component: React.ComponentType<TProps>,
  container: HTMLElement,
  initialProps: TProps,
): LoomPanelMountHandle<TProps> {
  const root: Root = createRoot(container);
  let disposed = false;

  const renderProps = (props: TProps) => {
    if (disposed) return;
    root.render(
      <React.StrictMode>
        <Component {...props} />
      </React.StrictMode>,
    );
  };

  renderProps(initialProps);

  return {
    update: (nextProps: TProps) => {
      renderProps(nextProps);
    },
    unmount: () => {
      if (disposed) return;
      disposed = true;
      root.unmount();
    },
  };
}

export interface LoomPanelToastAdapter {
  info?: (message: string) => void;
  success?: (message: string) => void;
  error?: (message: string) => void;
}

export function arrayBufferToBase64Chunked(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export interface CopyIconButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "value" | "onClick"> {
  value: string;
  label: string;
  hideNativeTitle?: boolean | undefined;
}

export const CopyIconButton = React.forwardRef<HTMLButtonElement, CopyIconButtonProps>(
  function CopyIconButton(
    { value, label, className, hideNativeTitle = false, ...buttonProps },
    ref,
  ) {
    const [copied, setCopied] = React.useState(false);
    const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

    React.useEffect(() => {
      return () => {
        if (timerRef.current !== null) clearTimeout(timerRef.current);
      };
    }, []);

    const handleCopy = async () => {
      try {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        if (timerRef.current !== null) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          setCopied(false);
        }, 1500);
      } catch {
        setCopied(false);
      }
    };

    return (
      <Button
        ref={ref}
        type="button"
        variant="ghost"
        size="icon-xs"
        className={className}
        title={hideNativeTitle ? undefined : label}
        aria-label={label}
        {...buttonProps}
        onClick={() => void handleCopy()}
      >
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      </Button>
    );
  },
);

export function resolveSaveStatusLabel(
  state: "idle" | "saving" | "saved" | "error",
  labels?: {
    saving?: string | undefined;
    saved?: string | undefined;
    saveFailed?: string | undefined;
  },
  isEn = false,
): string {
  if (state === "saving") return labels?.saving ?? (isEn ? "Saving…" : "保存中…");
  if (state === "saved") return labels?.saved ?? (isEn ? "Saved" : "已保存");
  if (state === "error") return labels?.saveFailed ?? (isEn ? "Save failed" : "保存失败");
  return "";
}
