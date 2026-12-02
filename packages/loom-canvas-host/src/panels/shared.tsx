import { Button } from "@loom/components";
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

export function CopyIconButton({
  value,
  label,
  className,
}: {
  value: string;
  label: string;
  className?: string | undefined;
}) {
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
      type="button"
      variant="ghost"
      size="icon-xs"
      className={className}
      title={label}
      aria-label={label}
      onClick={() => void handleCopy()}
    >
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
    </Button>
  );
}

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
