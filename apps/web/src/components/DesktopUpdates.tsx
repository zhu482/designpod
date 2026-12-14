import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@designpod/chat-ui/hooks";
import type { DesktopUpdateState } from "@designpod/contracts";
import { Button, toast } from "@designpod/ui-web";
import { CloudDownload } from "lucide-react";
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { desktopBridge } from "../lib/platform/desktop";

function useDesktopUpdates() {
  const { t } = useLingui();
  const bridge = desktopBridge()?.update;
  const [state, setState] = useState<DesktopUpdateState | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmedCheck, setConfirmedCheck] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const revision = useRef(0);

  // Each finished read schedules the next one, two seconds on.
  const [nextRefresh, setNextRefresh] = useState<object | null>(null);
  async function refresh() {
    if (!bridge) return;
    const started = revision.current;
    try {
      const next = await bridge.state();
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
  useTimeout(() => void refresh(), bridge && nextRefresh ? 2_000 : null, nextRefresh);

  async function act(action: "check" | "install") {
    if (!bridge || pending.current) return;
    pending.current = true;
    revision.current++;
    setBusy(true);
    setError(null);
    if (action === "check") setConfirmedCheck(null);
    try {
      const next = await bridge[action]();
      setState(next);
      if (
        action === "check" &&
        next.phase === "idle" &&
        !next.message &&
        next.checkedAt !== state?.checkedAt
      ) {
        setConfirmedCheck(next.checkedAt);
      }
      if (next.phase === "error" || action === "install") {
        setError(next.message);
      }
    } catch {
      setError(t`Could not complete the update. Try again.`);
    } finally {
      revision.current++;
      pending.current = false;
      setBusy(false);
    }
  }
  return { state, busy, error, act, confirmedCheck };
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
  const prompt = Boolean(
    state &&
      (state.phase === "ready" || (error && state.availableVersion)) &&
      dismissed !== state.availableVersion,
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

function DesktopUpdatePrompt({ onLater }: { onLater: (version: string | null) => void }) {
  const { t } = useLingui();
  const updates = useContext(UpdatesContext);
  if (!updates?.state) return null;
  const { state, busy, error, act } = updates;
  const ready = state.phase === "ready";
  const version = state.availableVersion;
  const failureText = error ?? state.message;
  return (
    <aside
      aria-label={t`Desktop update`}
      className="flex flex-col gap-1.5 text-popover-foreground"
    >
      <div className="flex items-center gap-3">
        <span className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={`size-2 shrink-0 rounded-full ${
              failureText ? "bg-amber-500" : "bg-emerald-500"
            }`}
          />
          <span className="truncate text-[13px] font-medium text-foreground">
            {ready && version ? (
              <Trans>DesignPod v{version} is ready</Trans>
            ) : (
              <Trans>Desktop update</Trans>
            )}
          </span>
        </span>
        <div className="ms-1 flex shrink-0 items-center gap-1">
          <Button
            size="sm"
            className="h-7 rounded-full bg-primary px-3 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
            disabled={busy}
            onClick={() => void act(ready ? "install" : "check")}
          >
            {ready ? (
              <Trans>Restart to update</Trans>
            ) : (
              <Trans>Check for updates</Trans>
            )}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 rounded-full px-2.5 text-[12px] font-normal text-muted-foreground hover:bg-secondary/80 hover:text-foreground"
            disabled={busy}
            onClick={() => onLater(state.availableVersion)}
          >
            <Trans>Later</Trans>
          </Button>
        </div>
      </div>
      {failureText ? (
        <p role="status" className="ps-4 text-[12px] leading-4 text-muted-foreground">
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
  return {
    supported: Boolean(state && phase !== "unsupported"),
    phase,
    currentVersion: state?.currentVersion ?? null,
    availableVersion: state?.availableVersion ?? null,
    percent: state?.percent ?? null,
    busy: updates?.busy ?? false,
    error: updates?.error ?? null,
    message: state?.message ?? null,
    ready: phase === "ready",
    downloading: phase === "available" || phase === "downloading",
    checking: phase === "checking",
    check: () => {
      void updates?.act("check");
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
    busy: updates?.busy ?? false,
    install: () => {
      void updates?.act("install");
    },
  };
}

export function DesktopUpdateSection() {
  const { t } = useLingui();
  const updates = useContext(UpdatesContext);
  if (!updates?.state) return null;
  const { state, busy, error, act, confirmedCheck } = updates;
  const ready = state.phase === "ready";
  const downloading = state.phase === "available" || state.phase === "downloading";
  const checking = busy || state.phase === "checking";
  const version = state.availableVersion;
  const percent = Math.max(0, Math.min(100, Math.round(state.percent ?? 0)));
  const statusDetail =
    error ??
    state.message ??
    (ready && version ? (
      <Trans>v{version} is ready to install</Trans>
    ) : downloading ? (
      version ? (
        t`Downloading v${version} · ${percent}%`
      ) : (
        `${percent}%`
      )
    ) : state.phase === "idle" && confirmedCheck && state.checkedAt === confirmedCheck ? (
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
            <CloudDownload className="size-4" />
            {ready ? (
              <span className="absolute top-0 right-0 size-2.5 rounded-full bg-emerald-500 ring-2 ring-card" />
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
              {statusDetail ?? <Trans>Automatically downloads updates in the background.</Trans>}
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          className="shrink-0 rounded-full bg-primary px-4 py-2 text-label font-medium text-primary-foreground hover:bg-primary/90"
          disabled={downloading || checking}
          onClick={() => void act(ready ? "install" : "check")}
        >
          {ready ? (
            <Trans>Restart to update</Trans>
          ) : downloading ? (
            <Trans>Downloading…</Trans>
          ) : checking ? (
            <Trans>Checking…</Trans>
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
