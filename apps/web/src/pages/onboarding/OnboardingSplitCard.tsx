import { Box } from "lucide-react";
import type { ReactNode } from "react";
import { WindowChrome } from "../../components/WindowChrome";
import { desktopBridge, windowChromeKind } from "../../lib/platform/desktop";

export type OnboardingArtwork = "studio" | "engine" | "privacy";

const ARTWORK_META: Record<OnboardingArtwork, { src: string; alt: string }> = {
  studio: {
    src: "/onboarding/art-studio.jpg",
    alt: "Open DesignBot 3D 工作室",
  },
  engine: {
    src: "/onboarding/art-engine.jpg",
    alt: "Open DesignBot AI 引擎模块",
  },
  privacy: {
    src: "/onboarding/art-privacy.jpg",
    alt: "Open DesignBot 本机权限与隐私保护",
  },
};

export function LoomBrandBadge({ size = "md" }: { size?: "sm" | "md" }) {
  const box = size === "sm" ? "size-6 rounded-[6px]" : "size-8 rounded-[12px] shadow-sm";
  const icon = size === "sm" ? "size-3.5" : "size-[18px]";
  return (
    <span
      data-rakazo-logo=""
      className={`inline-flex ${box} items-center justify-center bg-primary text-primary-foreground`}
      aria-hidden="true"
    >
      <Box className={icon} />
    </span>
  );
}

export function OnboardingLoadingSplash({
  message = "正在启动本地创意工作室…",
}: {
  message?: string;
}) {
  const desktop = desktopBridge();
  const isDesktop = Boolean(desktop);
  const chromeKind = windowChromeKind(desktop);

  if (isDesktop) {
    return (
      <div className="loom-onboarding-surface relative flex h-full w-full flex-col overflow-hidden bg-card antialiased">
        {chromeKind !== "none" ? (
          <div className="app-drag absolute inset-x-0 top-0 z-20 flex h-11 items-center justify-end px-4">
            <WindowChrome />
          </div>
        ) : null}
        <section className="relative flex flex-1 flex-col items-center justify-center bg-card p-8">
          <div className="flex flex-col items-center gap-6">
            <div className="loom-onboarding-art size-24 overflow-hidden rounded-[24px] border border-border shadow-sm">
              <img
                src={ARTWORK_META.studio.src}
                alt={ARTWORK_META.studio.alt}
                className="size-full object-cover"
              />
            </div>
            <div className="flex flex-col items-center gap-3">
              <div className="flex items-center gap-2">
                <LoomBrandBadge size="sm" />
                <span className="text-[18px] leading-[24px] font-semibold tracking-[-0.2px] text-foreground">
                  Open DesignBot
                </span>
              </div>
              <div className="h-1 w-44 overflow-hidden rounded-full bg-accent">
                <div className="loom-loading-bar h-full w-16 rounded-full bg-primary" />
              </div>
              <span className="text-[12px] leading-[18px] text-muted-foreground">{message}</span>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="loom-onboarding-surface flex min-h-full w-full flex-col bg-secondary antialiased">
      <div className="flex flex-1 items-center justify-center p-6">
        <main className="grid min-h-[640px] w-full max-w-5xl grid-cols-1 overflow-hidden rounded-[24px] border border-border bg-card shadow-2xl">
          <section className="relative flex min-h-[640px] w-full flex-col items-center justify-center bg-card p-8">
            <div className="flex flex-col items-center gap-6">
              <div className="loom-onboarding-art size-24 overflow-hidden rounded-[24px] border border-border shadow-sm">
                <img
                  src={ARTWORK_META.studio.src}
                  alt={ARTWORK_META.studio.alt}
                  className="size-full object-cover"
                />
              </div>
              <div className="flex flex-col items-center gap-3">
                <div className="flex items-center gap-2">
                  <LoomBrandBadge size="sm" />
                  <span className="text-[18px] leading-[24px] font-semibold tracking-[-0.2px] text-foreground">
                    Loom
                  </span>
                </div>
                <div className="h-1 w-44 overflow-hidden rounded-full bg-accent">
                  <div className="loom-loading-bar h-full w-16 rounded-full bg-primary" />
                </div>
                <span className="text-[12px] leading-[18px] text-muted-foreground">{message}</span>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

export function OnboardingSplitCard({
  artwork,
  surface,
  panelClassName,
  children,
}: {
  artwork: OnboardingArtwork;
  surface?: "auth" | "onboarding";
  panelClassName?: string;
  children: ReactNode;
}) {
  const desktop = desktopBridge();
  const isDesktop = Boolean(desktop);
  const chromeKind = windowChromeKind(desktop);
  const art = ARTWORK_META[artwork];

  // In Desktop APP mode, fill the native window seamlessly on pure white —
  // zero outer margins, zero gap seam between art and form, and no corner logo.
  if (isDesktop) {
    return (
      <div
        className="loom-onboarding-surface relative flex h-full w-full flex-col overflow-hidden bg-card antialiased"
        data-rakazo-surface={surface}
      >
        {chromeKind !== "none" ? (
          <div className="app-drag absolute inset-x-0 top-0 z-20 flex h-11 items-center justify-end px-4">
            <WindowChrome />
          </div>
        ) : null}

        <main className="grid h-full min-h-0 w-full grid-cols-1 gap-0 overflow-hidden bg-card p-0 md:grid-cols-12">
          <div className="loom-onboarding-art relative hidden h-full min-h-0 items-center justify-center overflow-hidden md:col-span-5 md:flex">
            <img src={art.src} alt={art.alt} className="size-full object-cover" />
          </div>

          <div
            className={
              panelClassName
                ? `${panelClassName} min-h-0 overflow-hidden ${chromeKind !== "none" ? "pt-10" : ""}`
                : `flex h-full min-h-0 flex-col justify-between overflow-hidden bg-card px-8 py-6 md:col-span-7 md:px-12 ${chromeKind !== "none" ? "md:pt-10" : "md:py-6"}`
            }
          >
            {children}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div
      className="loom-onboarding-surface flex min-h-full w-full flex-col bg-secondary antialiased"
      data-rakazo-surface={surface}
    >
      <div className="flex flex-1 items-center justify-center p-4 sm:p-6">
        <main className="grid h-[min(680px,calc(100vh-32px))] min-h-[520px] w-full max-w-5xl grid-cols-1 overflow-hidden rounded-[24px] border border-border bg-card shadow-2xl sm:h-[min(680px,calc(100vh-48px))]">
          <section className="grid h-full min-h-0 w-full grid-cols-1 gap-0 overflow-hidden md:grid-cols-12">
            {/* Left Editorial Art Frame (5 cols) */}
            <div className="loom-onboarding-art relative hidden h-full min-h-0 items-center justify-center overflow-hidden md:col-span-5 md:flex">
              <img src={art.src} alt={art.alt} className="size-full object-cover" />
            </div>

            {/* Right Panel (7 cols) */}
            <div
              className={
                panelClassName
                  ? `${panelClassName} h-full min-h-0 overflow-hidden`
                  : "flex h-full min-h-0 flex-col justify-between overflow-hidden bg-card px-6 py-6 md:col-span-7 md:px-10 md:py-6"
              }
            >
              {children}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
