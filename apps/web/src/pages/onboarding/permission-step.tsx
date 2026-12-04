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
      setNotice("当前为浏览器模式，屏幕录制权限仅桌面端需要。");
      return true;
    }
    if (desktop.screenshot?.openPermissionSettings) {
      const ok = await desktop.screenshot.openPermissionSettings();
      const refreshed = await refreshPermissions();
      if (refreshed.screen === "granted") {
        setNotice("屏幕录制权限已开启。");
        return true;
      }
      if (ok) {
        setNotice("已打开系统「隐私与安全性 → 屏幕录制」，勾选 Open DesignBot 后状态会自动刷新。");
        return true;
      }
    }
    setNotice("请手动打开 macOS「系统设置 → 隐私与安全性 → 屏幕录制」并勾选 Open DesignBot。");
    return false;
  }, [desktop, refreshPermissions]);

  const requestAccessibilityPermission = useCallback(async (): Promise<boolean> => {
    if (!desktop) {
      setAccessibilityState("granted");
      setNotice("当前为浏览器模式，辅助功能权限仅桌面端需要。");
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
      setNotice("辅助功能权限已开启。");
      return true;
    }
    if (openedOrGranted) {
      setNotice("已打开系统「隐私与安全性 → 辅助功能」，勾选 Open DesignBot 后状态会自动刷新。");
      return true;
    }
    setNotice("请打开 macOS「系统设置 → 隐私与安全性 → 辅助功能」并勾选 Open DesignBot（或重启桌面端后再试）。");
    return false;
  }, [desktop, refreshPermissions]);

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
    if (!desktop || (screenState === "granted" && accessibilityState === "granted") || triggeredOnce) {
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
          "已唤起系统授权设置，勾选 Open DesignBot 后状态会自动更新；也可以现在直接进入工作台，稍后再开启。",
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
        <span className="text-[12px] leading-[16px] font-medium text-muted-foreground">
          步骤 3 / 3
        </span>
        <button
          type="button"
          onClick={onSkip}
          className="h-8 rounded-full px-3.5 text-[12px] leading-[16px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          跳过
        </button>
      </div>

      {/* Middle Permission Cards — adapts cleanly to short windows */}
      <div className="rk-scroll my-4 flex min-h-0 flex-1 flex-col justify-center gap-4 overflow-y-auto px-0.5">
        <div>
          <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.4px] text-foreground">
            授权系统权限
          </h1>
          <p className="mt-1 text-[12px] leading-[18px] text-muted-foreground">
            按需开启即可，不授权也能正常对话与使用画布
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
                  <span className="text-[14px] leading-[20px] font-semibold tracking-[-0.1px] text-foreground">
                    屏幕录制
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[12px] leading-[16px] font-medium ${
                      screenState === "granted"
                        ? "bg-success/10 text-success"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {screenState === "granted" ? "已授权" : "未授权"}
                  </span>
                </div>
                <p className="mt-1 text-[12px] leading-[18px] text-muted-foreground">
                  支持快捷键截图，一键送进画布或识图分析
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={requesting !== null}
              onClick={() => void handleRequestScreen()}
              className={`h-8 shrink-0 rounded-full px-4 text-[12px] leading-[16px] font-medium transition-colors disabled:opacity-50 ${
                screenState === "granted"
                  ? "bg-muted text-muted-foreground"
                  : "border border-border bg-card text-foreground hover:bg-muted"
              }`}
            >
              {requesting === "screen"
                ? "打开中…"
                : screenState === "granted"
                  ? "已开启"
                  : "去授权"}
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
                  <span className="text-[14px] leading-[20px] font-semibold tracking-[-0.1px] text-foreground">
                    辅助功能
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[12px] leading-[16px] font-medium ${
                      accessibilityState === "granted"
                        ? "bg-success/10 text-success"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {accessibilityState === "granted" ? "已授权" : "未授权"}
                  </span>
                </div>
                <p className="mt-1 text-[12px] leading-[18px] text-muted-foreground">
                  允许助手按指令操作浏览器与桌面应用
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={requesting !== null}
              onClick={() => void handleRequestAccessibility()}
              className={`h-8 shrink-0 rounded-full px-4 text-[12px] leading-[16px] font-medium transition-colors disabled:opacity-50 ${
                accessibilityState === "granted"
                  ? "bg-muted text-muted-foreground"
                  : "border border-border bg-card text-foreground hover:bg-muted"
              }`}
            >
              {requesting === "accessibility"
                ? "打开中…"
                : accessibilityState === "granted"
                  ? "已开启"
                  : "去授权"}
            </button>
          </article>
        </div>

        {notice ? (
          <p
            role="status"
            className="rounded-[12px] bg-secondary/80 px-3.5 py-2.5 text-[12px] leading-[18px] text-muted-foreground"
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
          className="inline-flex h-10 items-center gap-1 rounded-full px-4 text-[12px] leading-[16px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          上一步
        </button>
        <button
          type="button"
          disabled={requesting !== null}
          onClick={() => void handleAuthorizeAllAndStart()}
          className="h-10 rounded-full bg-primary px-6 text-[14px] leading-[20px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
        >
          {requesting === "all"
            ? "正在唤起授权…"
            : allGranted
              ? "开始使用"
              : triggeredOnce
                ? "直接进入工作台"
                : "一键授权并开始使用"}
        </button>
      </div>
    </OnboardingSplitCard>
  );
}
