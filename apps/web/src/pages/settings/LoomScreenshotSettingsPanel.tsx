import type { RakazoDesktopScreenshotPermissionStatus } from "@rakazo/contracts";
import { Switch, toast } from "@rakazo/ui-web";
import { CheckCircle2, ExternalLink, Keyboard, RotateCcw, ShieldAlert } from "lucide-react";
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
        <label htmlFor={htmlFor} className="block text-[13.5px] font-medium text-foreground">
          {title}
        </label>
      ) : (
        <div className="text-[13.5px] font-medium text-foreground">{title}</div>
      )}
      {description ? (
        <p className="text-[12px] leading-relaxed text-muted-foreground">{description}</p>
      ) : null}
    </div>
  );
}

export function LoomScreenshotSettingsPanel() {
  const [config, setConfig] = useState<LoomScreenshotConfig>(() => readLocalScreenshotConfig());
  const [recording, setRecording] = useState(false);
  const [permission, setPermission] = useState<RakazoDesktopScreenshotPermissionStatus>("unknown");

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
        toast.success(`截图快捷键已设为 ${formatShortcutDisplay(next.shortcut)}`);
      });
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recording]);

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
      toast.error("未能唤起系统权限弹窗，请手动前往「隐私与安全性 → 录屏与系统录音」开启");
    }
  };

  const isGranted = permission === "granted";

  return (
    <div className="space-y-5">
      <SettingsGroup title="常规">
        <SettingsRow
          label={
            <RowLabel
              htmlFor={enabledId}
              title="启用截图"
              description="开启后可通过快捷键随时框选截屏、轻标注，并直接发给 AI、放进画布或存入资料库。"
            />
          }
          control={
            <Switch
              id={enabledId}
              checked={config.enabled}
              onCheckedChange={(checked) => update({ enabled: checked })}
              aria-label="启用截图"
            />
          }
        />

        <SettingsRow
          label={
            <RowLabel
              title="屏幕录制权限"
              description={
                isDesktop
                  ? isGranted
                    ? "已获得系统录屏授权，可在任意窗口中直接使用全局快捷键截屏。"
                    : "点击「去授权」会唤起系统录屏权限请求并自动加入列表，勾选后自动生效。"
                  : "当前为网页端，点击截屏时会由浏览器向你请求屏幕共享权限；全局截屏请使用桌面端 App。"
              }
            />
          }
          control={
            isDesktop ? (
              <div className="flex items-center gap-1.5">
                {isGranted ? (
                  <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 text-[12px] font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="size-3.5" strokeWidth={2} />
                    <span>已授权</span>
                  </span>
                ) : (
                  <>
                    <span className="inline-flex h-7 items-center gap-1 rounded-full bg-amber-500/12 px-2.5 text-[12px] font-medium text-amber-700 dark:text-amber-400">
                      <ShieldAlert className="size-3.5" strokeWidth={2} />
                      <span>未授权</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleOpenPermission()}
                      className="inline-flex h-7 items-center gap-1 rounded-full bg-primary px-3 text-[12px] font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90"
                    >
                      <span>去授权</span>
                      <ExternalLink className="size-3" strokeWidth={2} />
                    </button>
                  </>
                )}
              </div>
            ) : (
              <span className="inline-flex h-7 items-center rounded-full bg-muted px-2.5 text-[12px] text-muted-foreground">
                网页端按次授权
              </span>
            )
          }
        />

        <SettingsRow
          label={
            <RowLabel
              title="截图快捷键"
              description={
                isDesktop
                  ? "桌面端全局生效，在任意软件中按下即可拉框截屏。"
                  : "在当前页面内按下即可呼出截屏。"
              }
            />
          }
          control={
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!config.enabled}
                onClick={() => setRecording((v) => !v)}
                className={`inline-flex h-7 min-w-[104px] items-center justify-center gap-1.5 rounded-full border px-3 font-mono text-[12px] font-medium transition-colors disabled:opacity-45 ${
                  recording
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border/80 bg-muted/40 text-foreground hover:bg-muted"
                }`}
              >
                <Keyboard className="size-3.5 opacity-70" strokeWidth={1.8} />
                <span>{recording ? "按下组合键…" : formatShortcutDisplay(config.shortcut)}</span>
              </button>
              {config.shortcut !== DEFAULT_LOOM_SCREENSHOT_CONFIG.shortcut ? (
                <button
                  type="button"
                  title="恢复默认快捷键"
                  aria-label="恢复默认快捷键"
                  onClick={() => update({ shortcut: DEFAULT_LOOM_SCREENSHOT_CONFIG.shortcut })}
                  className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <RotateCcw className="size-3.5" strokeWidth={1.8} />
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
                title="截图时隐藏主窗口"
                description="触发截屏前先暂时隐藏本窗口，方便直接截取背后的网页或设计稿。"
              />
            }
            control={
              <Switch
                id={hideWindowId}
                checked={config.hideWindowOnCapture}
                disabled={!config.enabled}
                onCheckedChange={(checked) => update({ hideWindowOnCapture: checked })}
                aria-label="截图时隐藏主窗口"
              />
            }
          />
        ) : null}
      </SettingsGroup>
    </div>
  );
}
