import { useLingui } from "@lingui/react/macro";
import { ArrowLeft, Monitor, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { desktopBridge } from "../../lib/platform/desktop";
import { OnboardingSplitCard } from "./OnboardingSplitCard";

type PermissionGrantState = "granted" | "pending";

export function PermissionStep({
  onBack,
  onSkip,
  onComplete,
}: {
  onBack: () => void;
  onSkip: () => void;
  onComplete: () => void;
}) {
  const { t } = useLingui();
  const desktop = desktopBridge();
  const [screenState, setScreenState] = useState<PermissionGrantState>("pending");
  const [accessibilityState, setAccessibilityState] = useState<PermissionGrantState>("pending");
  const [requesting, setRequesting] = useState<"screen" | "accessibility" | "all" | null>(null);
  const [triggeredOnce, setTriggeredOnce] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refreshPermissions = useCallback(async (): Promise<{
    screen: PermissionGrantState;
    accessibility: PermissionGrantState;
  }> => {
    if (!desktop) {
      return { screen: screenState, accessibility: accessibilityState };
    }
    let nextScreen: PermissionGrantState = "pending";
    let nextAccessibility: PermissionGrantState = "pending";
    try {
      const status = await desktop.screenshot?.permissionStatus?.();
      if (status === "granted") nextScreen = "granted";
    } catch {
      // Non-fatal if screenshot bridge is unavailable on this OS.
    }
    try {
      const accStatus = await desktop.screenshot?.accessibilityStatus?.();
      if (accStatus === "granted") nextAccessibility = "granted";
    } catch {
      // Non-fatal if older desktop preload doesn't expose accessibilityStatus.
    }
    setScreenState(nextScreen);
    setAccessibilityState(nextAccessibility);
    return { screen: nextScreen, accessibility: nextAccessibility };
  }, [accessibilityState, desktop, screenState]);

  useEffect(() => {
    void refreshPermissions();
    const onFocus = () => void refreshPermissions();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshPermissions]);

  const requestScreenPermission = useCallback(async (): Promise<boolean> => {
    if (!desktop) {
      setScreenState("granted");
      setNotice(t`Screen recording permission is only needed in the desktop app.`);
      return true;
    }
    if (desktop.screenshot?.openPermissionSettings) {
      const ok = await desktop.screenshot.openPermissionSettings();
      const refreshed = await refreshPermissions();
      if (refreshed.screen === "granted") {
        setNotice(t`Screen recording permission granted.`);
        return true;
      }
      if (ok) {
        setNotice(
          t`Opened Privacy & Security → Screen Recording. Check Open DesignBot and the status will refresh automatically.`,
        );
        return true;
      }
    }
    setNotice(
      t`Please open macOS System Settings → Privacy & Security → Screen Recording and enable Open DesignBot.`,
    );
    return false;
  }, [desktop, refreshPermissions, t]);

  const requestAccessibilityPermission = useCallback(async (): Promise<boolean> => {
    if (!desktop) {
      setAccessibilityState("granted");
      setNotice(t`Accessibility permission is only needed in the desktop app.`);
      return true;
    }
    let openedOrGranted = false;
    if (desktop.screenshot?.openAccessibilitySettings) {
      try {
        openedOrGranted = await desktop.screenshot.openAccessibilitySettings();
      } catch {
        openedOrGranted = false;
      }
    }
    if (!openedOrGranted && desktop.computer?.requestAccess) {
      try {
        const granted = await desktop.computer.requestAccess();
        if (granted) {
          setAccessibilityState("granted");
          openedOrGranted = true;
        }
      } catch {
        // Non-managed dev instance: fall through to guidance notice.
      }
    }
    const refreshed = await refreshPermissions();
    if (refreshed.accessibility === "granted") {
      setNotice(t`Accessibility permission granted.`);
      return true;
    }
    if (openedOrGranted) {
      setNotice(
        t`Opened Privacy & Security → Accessibility. Check Open DesignBot and the status will refresh automatically.`,
      );
      return true;
    }
    setNotice(
      t`Please open macOS System Settings → Privacy & Security → Accessibility and enable Open DesignBot (or restart the desktop app).`,
    );
    return false;
  }, [desktop, refreshPermissions, t]);

  const handleRequestScreen = async () => {
    if (requesting) return;
    setRequesting("screen");
    setNotice(null);
    try {
      await requestScreenPermission();
    } finally {
      setRequesting(null);
    }
  };

  const handleRequestAccessibility = async () => {
    if (requesting) return;
    setRequesting("accessibility");
    setNotice(null);
    try {
      await requestAccessibilityPermission();
    } finally {
      setRequesting(null);
    }
  };

  const handleAuthorizeAllAndStart = async () => {
    if (requesting) return;
    // If both are already granted, or user already triggered system settings once and now clicks to enter, proceed immediately.
    if (
      !desktop ||
      (screenState === "granted" && accessibilityState === "granted") ||
      triggeredOnce
    ) {
      onComplete();
      return;
    }
    setRequesting("all");
    setNotice(null);
    try {
      if (screenState !== "granted") {
        await requestScreenPermission();
      }
      if (accessibilityState !== "granted") {
        await requestAccessibilityPermission();
      }
      const latest = await refreshPermissions();
      setTriggeredOnce(true);
      if (latest.screen === "granted" && latest.accessibility === "granted") {
        onComplete();
      } else {
        setNotice(
          t`Opened system settings. Check Open DesignBot to update the status automatically, or enter the workspace now and grant permissions later.`,
        );
      }
    } finally {
      setRequesting(null);
    }
  };

  const allGranted = screenState === "granted" && accessibilityState === "granted";

  return (
    <OnboardingSplitCard artwork="privacy" surface="onboarding">
      {/* Top Bar */}
      <div className="flex shrink-0 items-center justify-between">
        <span className="text-label leading-[16px] font-medium text-muted-foreground">
          {t`Step 3 of 3`}
        </span>
        <button
          type="button"
          onClick={onSkip}
          className="h-8 rounded-full px-3.5 text-label leading-[16px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          {t`Skip`}
        </button>
      </div>

      {/* Middle Permission Cards — adapts cleanly to short windows */}
      <div className="rk-scroll my-4 flex min-h-0 flex-1 flex-col justify-center gap-4 overflow-y-auto px-0.5">
        <div>
          <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.4px] text-foreground">
            {t`Grant system permissions`}
          </h1>
          <p className="mt-1 text-label leading-[18px] text-muted-foreground">
            {t`Optional — you can still chat and use the canvas without granting these`}
          </p>
        </div>

        <div className="flex flex-col gap-2.5">
          {/* Screen Recording Permission Card */}
          <article className="flex items-center justify-between gap-3 rounded-[16px] border border-border bg-card p-4">
            <div className="flex min-w-0 items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-border bg-card text-foreground">
                <Monitor className="size-[18px]" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-body leading-[20px] font-semibold tracking-[-0.1px] text-foreground">
                    {t`Screen Recording`}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-label leading-[16px] font-medium ${
                      screenState === "granted"
                        ? "bg-success/10 text-success"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {screenState === "granted" ? t`Granted` : t`Not granted`}
                  </span>
                </div>
                <p className="mt-1 text-label leading-[18px] text-muted-foreground">
                  {t`Take shortcut screenshots and send them straight to the canvas or AI`}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={requesting !== null}
              onClick={() => void handleRequestScreen()}
              className={`h-8 shrink-0 rounded-full px-4 text-label leading-[16px] font-medium transition-colors disabled:opacity-50 ${
                screenState === "granted"
                  ? "bg-muted text-muted-foreground"
                  : "border border-border bg-card text-foreground hover:bg-muted"
              }`}
            >
              {requesting === "screen"
                ? t`Opening…`
                : screenState === "granted"
                  ? t`Enabled`
                  : t`Grant`}
            </button>
          </article>

          {/* Accessibility Permission Card */}
          <article className="flex items-center justify-between gap-3 rounded-[16px] border border-border bg-card p-4">
            <div className="flex min-w-0 items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-border bg-card text-foreground">
                <ShieldCheck className="size-[18px]" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-body leading-[20px] font-semibold tracking-[-0.1px] text-foreground">
                    {t`Accessibility`}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-label leading-[16px] font-medium ${
                      accessibilityState === "granted"
                        ? "bg-success/10 text-success"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {accessibilityState === "granted" ? t`Granted` : t`Not granted`}
                  </span>
                </div>
                <p className="mt-1 text-label leading-[18px] text-muted-foreground">
                  {t`Allow bots to control browsers and desktop apps when instructed`}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={requesting !== null}
              onClick={() => void handleRequestAccessibility()}
              className={`h-8 shrink-0 rounded-full px-4 text-label leading-[16px] font-medium transition-colors disabled:opacity-50 ${
                accessibilityState === "granted"
                  ? "bg-muted text-muted-foreground"
                  : "border border-border bg-card text-foreground hover:bg-muted"
              }`}
            >
              {requesting === "accessibility"
                ? t`Opening…`
                : accessibilityState === "granted"
                  ? t`Enabled`
                  : t`Grant`}
            </button>
          </article>
        </div>

        {notice ? (
          <p
            role="status"
            className="rounded-[12px] bg-secondary/80 px-3.5 py-2.5 text-label leading-[18px] text-muted-foreground"
          >
            {notice}
          </p>
        ) : null}
      </div>

      {/* Bottom Action Bar */}
      <div className="flex shrink-0 items-center justify-between border-t border-border pt-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex h-10 items-center gap-1 rounded-full px-4 text-label leading-[16px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          {t`Back`}
        </button>
        <button
          type="button"
          disabled={requesting !== null}
          onClick={() => void handleAuthorizeAllAndStart()}
          className="h-10 rounded-full bg-primary px-6 text-body leading-[20px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
        >
          {requesting === "all"
            ? t`Opening settings…`
            : allGranted
              ? t`Get started`
              : triggeredOnce
                ? t`Enter workspace`
                : t`Grant & Get Started`}
        </button>
      </div>
    </OnboardingSplitCard>
  );
}
