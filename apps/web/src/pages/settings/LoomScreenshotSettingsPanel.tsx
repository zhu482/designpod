import { useLingui } from "@lingui/react/macro";
import type { OdbDesktopScreenshotPermissionStatus } from "@opendesignbot/contracts";
import { Switch, toast } from "@opendesignbot/ui-web";
import {
  CircleCheck as CheckCircle2,
  ExternalLink,
  Keyboard,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { SettingsGroup, SettingsRow } from "../../components/settings/SettingsRows";
import {
  DEFAULT_LOOM_SCREENSHOT_CONFIG,
  formatShortcutDisplay,
  keyboardEventToAccelerator,
  loadScreenshotConfig,
  type LoomScreenshotConfig,
  readLocalScreenshotConfig,
  saveScreenshotConfig,
} from "../../lib/loom/screenshot-settings";
import { desktopBridge } from "../../lib/platform/desktop";

function RowLabel({
  htmlFor,
  title,
  description,
}: {
  htmlFor?: string;
  title: string;
  description?: string;
}) {
  return (
    <div className="space-y-0.5">
      {htmlFor ? (
        <label htmlFor={htmlFor} className="block text-body font-medium text-foreground">
          {title}
        </label>
      ) : (
        <div className="text-body font-medium text-foreground">{title}</div>
      )}
      {description ? (
        <p className="text-label leading-relaxed text-muted-foreground">{description}</p>
      ) : null}
    </div>
  );
}

export function LoomScreenshotSettingsPanel() {
  const { t } = useLingui();
  const [config, setConfig] = useState<LoomScreenshotConfig>(() => readLocalScreenshotConfig());
  const [recording, setRecording] = useState(false);
  const [permission, setPermission] = useState<OdbDesktopScreenshotPermissionStatus>("unknown");

  const bridge = desktopBridge()?.screenshot;
  const isDesktop = Boolean(bridge);
  const enabledId = useId();
  const hideWindowId = useId();

  const refreshPermission = useCallback(async () => {
    if (!bridge?.permissionStatus) return;
    try {
      const next = await bridge.permissionStatus();
      setPermission(next);
    } catch {
      setPermission("unknown");
    }
  }, [bridge]);

  useEffect(() => {
    let active = true;
    void loadScreenshotConfig().then((loaded) => {
      if (active) setConfig(loaded);
    });
    void refreshPermission();
    const onFocus = () => {
      void refreshPermission();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [refreshPermission]);

  useEffect(() => {
    if (!isDesktop || permission === "granted") return;
    const timer = window.setInterval(() => {
      void refreshPermission();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [isDesktop, permission, refreshPermission]);

  useEffect(() => {
    if (!recording) return;
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setRecording(false);
        return;
      }
      const accel = keyboardEventToAccelerator(event);
      if (!accel) return;
      setRecording(false);
      void saveScreenshotConfig({ shortcut: accel }).then((next) => {
        setConfig(next);
        toast.success(t`Screenshot shortcut set to ${formatShortcutDisplay(next.shortcut)}`);
      });
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recording, t]);

  const update = (patch: Partial<LoomScreenshotConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
    void saveScreenshotConfig(patch).then((next) => {
      setConfig(next);
    });
  };

  const handleOpenPermission = async () => {
    if (!bridge?.openPermissionSettings) return;
    const ok = await bridge.openPermissionSettings();
    void refreshPermission();
    if (!ok) {
      toast.error(
        t`Could not open system permission settings. Please enable Screen Recording under Privacy & Security manually.`,
      );
    }
  };

  const isGranted = permission === "granted";

  return (
    <div className="space-y-5">
      <SettingsGroup title={t`General`}>
        <SettingsRow
          label={
            <RowLabel
              htmlFor={enabledId}
              title={t`Enable screenshot`}
              description={t`Capture a region with a shortcut, annotate quickly, and send directly to AI, canvas, or library.`}
            />
          }
          control={
            <Switch
              id={enabledId}
              checked={config.enabled}
              onCheckedChange={(checked) => update({ enabled: checked })}
              aria-label={t`Enable screenshot`}
            />
          }
        />

        <SettingsRow
          label={
            <RowLabel
              title={t`Screen recording permission`}
              description={
                isDesktop
                  ? isGranted
                    ? t`System screen recording permission granted. Global shortcut works in any window.`
                    : t`Click Grant to open system permission settings and add the app; takes effect immediately after checking.`
                  : t`In web mode, the browser prompts for screen sharing on capture. Use the desktop app for global screenshots.`
              }
            />
          }
          control={
            isDesktop ? (
              <div className="flex items-center gap-1.5">
                {isGranted ? (
                  <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 text-label font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="size-3.5" />
                    <span>{t`Granted`}</span>
                  </span>
                ) : (
                  <>
                    <span className="inline-flex h-7 items-center gap-1 rounded-full bg-amber-500/12 px-2.5 text-label font-medium text-amber-700 dark:text-amber-400">
                      <ShieldAlert className="size-3.5" />
                      <span>{t`Not granted`}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleOpenPermission()}
                      className="inline-flex h-7 items-center gap-1 rounded-full bg-primary px-3 text-label font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90"
                    >
                      <span>{t`Grant`}</span>
                      <ExternalLink className="size-3" />
                    </button>
                  </>
                )}
              </div>
            ) : (
              <span className="inline-flex h-7 items-center rounded-full bg-muted px-2.5 text-label text-muted-foreground">
                {t`Per-capture browser prompt`}
              </span>
            )
          }
        />

        <SettingsRow
          label={
            <RowLabel
              title={t`Screenshot shortcut`}
              description={
                isDesktop
                  ? t`Works globally across all apps on desktop.`
                  : t`Works within the current page.`
              }
            />
          }
          control={
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!config.enabled}
                onClick={() => setRecording((v) => !v)}
                className={`inline-flex h-7 min-w-[104px] items-center justify-center gap-1.5 rounded-full border px-3 font-mono text-label font-medium transition-colors disabled:opacity-45 ${
                  recording
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border/80 bg-muted/40 text-foreground hover:bg-muted"
                }`}
              >
                <Keyboard className="size-3.5 opacity-70" />
                <span>{recording ? t`Press shortcut…` : formatShortcutDisplay(config.shortcut)}</span>
              </button>
              {config.shortcut !== DEFAULT_LOOM_SCREENSHOT_CONFIG.shortcut ? (
                <button
                  type="button"
                  title={t`Reset default shortcut`}
                  aria-label={t`Reset default shortcut`}
                  onClick={() => update({ shortcut: DEFAULT_LOOM_SCREENSHOT_CONFIG.shortcut })}
                  className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <RotateCcw className="size-3.5" />
                </button>
              ) : null}
            </div>
          }
        />

        {isDesktop ? (
          <SettingsRow
            label={
              <RowLabel
                htmlFor={hideWindowId}
                title={t`Hide main window on capture`}
                description={t`Temporarily hide this window before capturing so you can grab web pages or designs behind it.`}
              />
            }
            control={
              <Switch
                id={hideWindowId}
                checked={config.hideWindowOnCapture}
                disabled={!config.enabled}
                onCheckedChange={(checked) => update({ hideWindowOnCapture: checked })}
                aria-label={t`Hide main window on capture`}
              />
            }
          />
        ) : null}
      </SettingsGroup>
    </div>
  );
}
