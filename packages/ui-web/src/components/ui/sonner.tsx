import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert } from "lucide-react";
import type * as React from "react";
import type { ToasterProps } from "sonner";
import { Toaster as Sonner, toast } from "sonner";

// Unified L1 Top-Center Toast following Ethereal Mist & Obsidian tokens across all surfaces.
const Toaster = ({
  position = "top-center",
  offset = 14,
  duration = 3200,
  visibleToasts = 3,
  toastOptions,
  ...props
}: ToasterProps) => {
  return (
    <Sonner
      className="toaster group"
      position={position}
      offset={offset}
      duration={duration}
      visibleToasts={visibleToasts}
      icons={{
        success: (
          <CircleCheck
            className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        ),
        info: (
          <Info
            className="size-4 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        ),
        warning: (
          <TriangleAlert
            className="size-4 shrink-0 text-warning"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        ),
        error: (
          <CircleAlert
            className="size-4 shrink-0 text-destructive"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        ),
        loading: (
          <LoaderCircle
            className="size-4 shrink-0 animate-spin text-muted-foreground"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        ),
      }}
      toastOptions={{
        ...toastOptions,
        classNames: {
          ...toastOptions?.classNames,
          toast:
            "!rounded-2xl !border !border-border/80 !bg-popover/95 !px-4 !py-2.5 !text-[13px] !font-medium !text-popover-foreground !shadow-[0_10px_32px_rgba(20,21,24,0.12)] backdrop-blur-md",
          title: "!text-[13px] !font-medium !text-popover-foreground !leading-5",
          description: "!text-[12px] !text-muted-foreground !leading-4",
          actionButton:
            "!rounded-full !bg-primary !px-3 !h-7 !text-[12px] !font-medium !text-primary-foreground",
          cancelButton:
            "!rounded-full !bg-muted !px-3 !h-7 !text-[12px] !font-medium !text-foreground",
        },
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "16px",
          zIndex: "var(--z-toast, 100)",
        } as React.CSSProperties
      }
      {...props}
    />
  );
};

export { Toaster, toast };
