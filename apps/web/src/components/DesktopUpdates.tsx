import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@designpod/chat-ui/hooks";
import type { DesktopUpdateState } from "@designpod/contracts";
import { Button, toast } from "@designpod/ui-web";
import { CircleArrowUp, CloudDownload, LoaderCircle, RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { desktopBridge } from "../lib/platform/desktop";

const NO_UPDATES_COOLDOWN_MS = 60_000;

function useDesktopUpdates() {
  const { t } = useLingui();
  const bridge = desktopBridge()?.update;
  const [state, setState] = useState<DesktopUpdateState | null>(null);
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [noUpdatesUntil, setNoUpdatesUntil] = useState<number | null>(null);
  const [, setCooldownTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const downloadInFlight = useRef(false);
  const revision = useRef(0);

  // Poll faster (500ms) during active downloads so progress bars animate smoothly; 2s otherwise.
  const [nextRefresh, setNextRefresh] = useState<object | null>(null);
  const pollIntervalMs = state?.phase === "downloading" ? 500 : 2_000;
  async function refresh() {
    if (!bridge) return;
    const started = revision.current;
    try {
      const next = await bridge.state();
      if (downloadInFlight.current && next.phase === "available") return;
      if (started === revision.current && !pending.current) {
        setState((current) =>
          current &&
          Object.entries(next).every(
            ([key, value]) => current[key as keyof DesktopUpdateState] === value,
          )
            ? current
            : next,
        );
      }
    } catch {
      // A disappearing bridge during shutdown should not interrupt the app.
    } finally {
      setNextRefresh({});
    }
  }
  useEffect(() => {
    void refresh();
  }, [bridge]);
  useTimeout(() => void refresh(), bridge && nextRefresh ? pollIntervalMs : null, nextRefresh);

  async function act(action: "check" | "download" | "install") {
    if (!bridge || installing) return;
    if (action === "download") {
      if (downloadInFlight.current || pending.current) return;
      downloadInFlight.current = true;
      setError(null);
      setState((current) =>
        current && current.phase === "available"
          ? { ...current, phase: "downloading", percent: 0, message: null }
          : current,
      );
      try {
        // Do NOT set pending.current during download: bridge.download() resolves only at 100%,
        // so refresh() must stay unblocked to stream live download-progress percentages.
        const next = await bridge.download();
        setState(next);
        if (next.phase === "error") {
          setError(next.message);
        }
      } catch {
        setError(t`Could not complete the update. Try again.`);
      } finally {
        downloadInFlight.current = false;
      }
      return;
    }
    if (pending.current) return;
    pending.current = true;
    revision.current++;
    setBusy(true);
    setError(null);
    if (action === "check") setNoUpdatesUntil(null);
    if (action === "install") setInstalling(true);
    try {
      const next = await bridge[action]();
      setState(next);
      if (action === "check" && next.phase === "idle" && !next.message) {
        const nowMs = Date.now();
        const parsedCheckedAt = next.checkedAt ? Date.parse(next.checkedAt) : Number.NaN;
        const checkedExpiry = Number.isFinite(parsedCheckedAt)
          ? parsedCheckedAt + NO_UPDATES_COOLDOWN_MS
          : 0;
        setNoUpdatesUntil(checkedExpiry > nowMs ? checkedExpiry : nowMs + NO_UPDATES_COOLDOWN_MS);
      }
      if (next.phase === "error" || (action === "install" && next.message)) {
        setError(next.message);
        if (action === "install") setInstalling(false);
      }
    } catch {
      setError(t`Could not complete the update. Try again.`);
      if (action === "install") setInstalling(false);
    } finally {
      revision.current++;
      pending.current = false;
      setBusy(false);
    }
  }

  const idleClean = Boolean(
    state && state.phase === "idle" && !state.message && !error && !busy && !installing,
  );
  const checkedAtMs = idleClean && state?.checkedAt ? Date.parse(state.checkedAt) : Number.NaN;
  const checkedUntil = Number.isFinite(checkedAtMs) ? checkedAtMs + NO_UPDATES_COOLDOWN_MS : 0;
  const cooldownUntil = idleClean ? Math.max(noUpdatesUntil ?? 0, checkedUntil) : 0;
  const upToDate = idleClean && cooldownUntil > Date.now();

  useEffect(() => {
    if (!idleClean || cooldownUntil <= Date.now()) return;
    const remainingMs = cooldownUntil - Date.now();
    const timer = setTimeout(() => {
      setNoUpdatesUntil(null);
      setCooldownTick((tick) => tick + 1);
    }, remainingMs);
    return () => clearTimeout(timer);
  }, [idleClean, cooldownUntil]);

  useEffect(() => {
    if ((state && state.phase !== "idle") || error) {
      setNoUpdatesUntil(null);
    }
  }, [state, error]);

  return { state, busy, installing, error, act, upToDate };
}

const UpdatesContext = createContext<ReturnType<typeof useDesktopUpdates> | null>(null);

const DESKTOP_UPDATE_TOAST = "desktop-update";

export function DesktopUpdatesProvider({ children }: { children: ReactNode }) {
  const updates = useDesktopUpdates();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const { state, error } = updates;
  useEffect(() => {
    if (error) setDismissed(null);
  }, [error]);
  // Keep normal update states (available / downloading / ready) out of the top toast so they
  // never obstruct the workspace; only surface the toast if an explicit error occurs.
  const prompt = Boolean(
    state &&
      error &&
      state.availableVersion &&
      dismissed !== `${state.phase}:${state.availableVersion}`,
  );
  // Keep the toast up while a retry runs, so a quick failure reuses it instead of racing
  // its dismissal.
  const [shown, setShown] = useState(false);
  const visible = prompt || (shown && updates.busy);
  useEffect(() => {
    setShown(visible);
  }, [visible]);
  useEffect(() => {
    if (!visible) return;
    // The app's Toaster renders inside this provider, so the toast reads live state from context.
    toast.custom(() => <DesktopUpdatePrompt onLater={setDismissed} />, {
      id: DESKTOP_UPDATE_TOAST,
      duration: Number.POSITIVE_INFINITY,
      dismissible: false,
    });
    return () => {
      toast.dismiss(DESKTOP_UPDATE_TOAST);
    };
  }, [visible]);
  return <UpdatesContext.Provider value={updates}>{children}</UpdatesContext.Provider>;
}

function DesktopUpdatePrompt({ onLater }: { onLater: (key: string | null) => void }) {
  const { t } = useLingui();
  const updates = useContext(UpdatesContext);
  if (!updates?.state) return null;
  const { state, busy, installing, error, act } = updates;
  const available = state.phase === "available";
  const downloading = state.phase === "downloading";
  const ready = state.phase === "ready";
  const version = state.availableVersion;
  const percent = Math.max(0, Math.min(100, Math.round(state.percent ?? 0)));
  const failureText = error ?? state.message;
  const dismissKey = `${state.phase}:${version ?? ""}`;
  return (
    <aside
      aria-label={t`Desktop update`}
      className="flex min-w-[290px] max-w-[calc(100vw-3rem)] flex-col gap-2 text-popover-foreground"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {downloading || installing ? (
            <LoaderCircle
              aria-hidden="true"
              className="size-4 shrink-0 animate-spin text-foreground"
            />
          ) : ready ? (
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full bg-emerald-500"
            />
          ) : available ? (
            <span
              aria-hidden="true"
              className="flex size-6 shrink-0 items-center justify-center rounded-full bg-secondary text-foreground"
            >
              <CircleArrowUp className="size-3.5" />
            </span>
          ) : (
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full bg-amber-500"
            />
          )}
          <div className="flex min-w-0 items-center gap-1.5">
            {installing ? (
              <span className="truncate text-[13px] font-medium text-foreground">
                <Trans>Restarting to install…</Trans>
              </span>
            ) : ready ? (
              <span className="truncate text-[13px] font-medium text-foreground">
                {version ? (
                  <Trans>v{version} is ready</Trans>
                ) : (
                  <Trans>Update is ready</Trans>
                )}
              </span>
            ) : downloading ? (
              <>
                <span className="truncate text-[13px] font-medium text-foreground">
                  {version ? (
                    <Trans>Downloading v{version}</Trans>
                  ) : (
                    <Trans>Downloading update</Trans>
                  )}
                </span>
                <span className="shrink-0 font-mono text-[12px] tabular-nums text-muted-foreground">
                  {percent}%
                </span>
              </>
            ) : available ? (
              <>
                <span className="truncate text-[13px] font-medium text-foreground">
                  <Trans>New version</Trans>
                </span>
                {version ? (
                  <span className="shrink-0 font-mono text-[12px] text-muted-foreground">
                    v{version}
                  </span>
                ) : null}
              </>
            ) : (
              <span className="truncate text-[13px] font-medium text-foreground">
                <Trans>Desktop update</Trans>
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {ready ? (
            <Button
              size="sm"
              className="h-7 gap-1.5 rounded-full bg-primary px-3 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
              disabled={busy || installing}
              onClick={() => void act("install")}
            >
              {installing ? (
                <LoaderCircle className="size-3 animate-spin" aria-hidden="true" />
              ) : null}
              {installing ? (
                <Trans>Installing…</Trans>
              ) : (
                <Trans>Restart now</Trans>
              )}
            </Button>
          ) : available ? (
            <Button
              size="sm"
              className="h-7 rounded-full bg-primary px-3 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
              disabled={busy}
              onClick={() => void act("download")}
            >
              <Trans>Update now</Trans>
            </Button>
          ) : downloading ? null : (
            <Button
              size="sm"
              className="h-7 rounded-full bg-primary px-3 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
              disabled={busy}
              onClick={() => void act("check")}
            >
              <Trans>Check for updates</Trans>
            </Button>
          )}
          {!installing ? (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 rounded-full px-2 text-[12px] font-normal text-muted-foreground hover:bg-secondary hover:text-foreground"
              disabled={busy}
              onClick={() => onLater(dismissKey)}
            >
              <Trans>Later</Trans>
            </Button>
          ) : null}
        </div>
      </div>
      {downloading ? (
        <div className="h-1 w-full overflow-hidden rounded-full bg-secondary">
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-300"
            style={{ width: `${Math.max(4, percent)}%` }}
          />
        </div>
      ) : null}
      {failureText ? (
        <p role="status" className="text-[12px] leading-4 text-muted-foreground">
          {failureText}
        </p>
      ) : null}
    </aside>
  );
}

export function useDesktopUpdateMenu() {
  const updates = useContext(UpdatesContext);
  const state = updates?.state ?? null;
  const phase = state?.phase ?? null;
  const checking = Boolean(
    (updates?.busy && phase !== "downloading" && !updates?.installing) || phase === "checking",
  );
  return {
    supported: Boolean(state && phase !== "unsupported"),
    phase,
    currentVersion: state?.currentVersion ?? null,
    availableVersion: state?.availableVersion ?? null,
    percent: state?.percent ?? null,
    busy: updates?.busy ?? false,
    installing: updates?.installing ?? false,
    error: updates?.error ?? null,
    message: state?.message ?? null,
    available: phase === "available",
    downloading: phase === "downloading",
    ready: phase === "ready",
    checking,
    failed: Boolean(phase === "error" || updates?.error),
    upToDate: updates?.upToDate ?? false,
    check: () => {
      void updates?.act("check");
    },
    download: () => {
      void updates?.act("download");
    },
    install: () => {
      void updates?.act("install");
    },
  };
}

export function useSidebarUpdate() {
  const updates = useContext(UpdatesContext);
  return {
    available: updates?.state?.phase === "ready",
    busy: (updates?.busy ?? false) || (updates?.installing ?? false),
    install: () => {
      void updates?.act("install");
    },
  };
}

export function DesktopUpdateSection() {
  const { t } = useLingui();
  const updates = useContext(UpdatesContext);
  if (!updates?.state) return null;
  const { state, busy, installing, error, act, upToDate } = updates;
  const available = state.phase === "available";
  const downloading = state.phase === "downloading";
  const ready = state.phase === "ready";
  const checking = (busy && !downloading && !installing) || state.phase === "checking";
  const version = state.availableVersion;
  const percent = Math.max(0, Math.min(100, Math.round(state.percent ?? 0)));
  const statusDetail =
    error ??
    state.message ??
    (installing ? (
      <Trans>Restarting to install…</Trans>
    ) : ready && version ? (
      <Trans>v{version} is ready to install</Trans>
    ) : downloading ? (
      version ? (
        t`Downloading v${version} · ${percent}%`
      ) : (
        `${percent}%`
      )
    ) : available && version ? (
      <Trans>v{version} is available to download</Trans>
    ) : upToDate ? (
      <Trans>Up to date</Trans>
    ) : null);

  return (
    <section
      data-testid="desktop-update-settings"
      className="rounded-3xl border border-border/60 bg-card px-6 py-5 shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3.5">
          <div
            className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary/85 text-foreground"
            aria-hidden="true"
          >
            {installing ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : ready ? (
              <RotateCw className="size-4 text-foreground" />
            ) : (
              <CloudDownload className="size-4" />
            )}
            {ready ? (
              <span className="absolute top-0 right-0 size-2.5 rounded-full bg-emerald-500 ring-2 ring-card" />
            ) : available ? (
              <span className="absolute top-0 right-0 size-2.5 rounded-full bg-primary ring-2 ring-card" />
            ) : null}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-body font-semibold text-foreground">
                <Trans>Desktop app</Trans>
              </span>
              <span className="rounded-full border border-border/70 bg-secondary/60 px-2 py-0.5 font-mono text-[11px] leading-none text-muted-foreground">
                v{state.currentVersion}
              </span>
            </div>
            <p role="status" className="mt-1 text-label leading-[18px] text-muted-foreground">
              {statusDetail ?? <Trans>Check for updates and install with one click.</Trans>}
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant={upToDate && !ready && !available && !downloading && !checking && !installing ? "secondary" : "default"}
          className={
            upToDate && !ready && !available && !downloading && !checking && !installing
              ? "shrink-0 cursor-not-allowed gap-1.5 rounded-full border border-border/70 bg-secondary px-4 py-2 text-label font-medium text-muted-foreground hover:bg-secondary disabled:opacity-100"
              : "shrink-0 gap-1.5 rounded-full bg-primary px-4 py-2 text-label font-medium text-primary-foreground hover:bg-primary/90"
          }
          disabled={downloading || checking || installing || upToDate}
          onClick={() => void act(ready ? "install" : available ? "download" : "check")}
        >
          {installing ? (
            <>
              <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
              <Trans>Installing…</Trans>
            </>
          ) : ready ? (
            <>
              <RotateCw className="size-3.5" aria-hidden="true" />
              <Trans>Restart now</Trans>
            </>
          ) : available ? (
            <Trans>Download update</Trans>
          ) : downloading ? (
            <Trans>Downloading…</Trans>
          ) : checking ? (
            <Trans>Checking…</Trans>
          ) : upToDate ? (
            <Trans>No updates available</Trans>
          ) : (
            <Trans>Check for updates</Trans>
          )}
        </Button>
      </div>
      {downloading ? (
        <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-300"
            style={{ width: `${Math.max(4, percent)}%` }}
          />
        </div>
      ) : null}
    </section>
  );
}
