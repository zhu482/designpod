import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@opendesignbot/chat-ui/hooks";
import type { DesktopUpdateState } from "@opendesignbot/contracts";
import { Button, toast } from "@opendesignbot/ui-web";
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
  return (
    <aside
      aria-label={t`Desktop update`}
      className="w-full rounded-xl border border-border bg-card p-3 text-card-foreground shadow-lg"
    >
      <div className="flex items-center gap-2">
        <Button
          disabled={busy}
          onClick={() => void act(state.phase === "ready" ? "install" : "check")}
        >
          {state.phase === "ready" ? (
            <Trans>Restart to update</Trans>
          ) : (
            <Trans>Check for updates</Trans>
          )}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => onLater(state.availableVersion)}>
          <Trans>Later</Trans>
        </Button>
      </div>
      {error || state.message ? (
        <p role="status" className="mt-2 text-body">
          {error ?? state.message}
        </p>
      ) : null}
    </aside>
  );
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
  const updates = useContext(UpdatesContext);
  if (!updates?.state) return null;
  const { state, busy, error, act, confirmedCheck } = updates;
  const ready = state.phase === "ready";
  const downloading = state.phase === "available" || state.phase === "downloading";
  const statusDetail =
    error ??
    state.message ??
    (downloading ? (
      `${state.percent ?? 0}%`
    ) : state.phase === "idle" && confirmedCheck && state.checkedAt === confirmedCheck ? (
      <Trans>Up to date</Trans>
    ) : null);

  return (
    <section
      data-testid="desktop-update-settings"
      className="flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-border/60 bg-card px-6 py-4 shadow-[0_4px_20px_rgba(20,21,24,0.03)] dark:shadow-none"
    >
      <div className="flex min-w-0 items-center gap-3">
        <div
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary/85 text-foreground"
          aria-hidden="true"
        >
          <CloudDownload className="size-4" />
        </div>
        <div className="min-w-0">
          <div className="text-[14px] font-semibold text-foreground">
            <Trans>Desktop app</Trans>
          </div>
          <p role="status" className="text-[12px] leading-[18px] text-muted-foreground">
            v{state.currentVersion}
            {statusDetail ? <> · {statusDetail}</> : null}
          </p>
        </div>
      </div>
      <Button
        type="button"
        size="sm"
        className="shrink-0 rounded-full bg-primary px-4 py-2 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
        disabled={busy || downloading || state.phase === "checking"}
        onClick={() => void act(ready ? "install" : "check")}
      >
        {ready ? (
          <Trans>Restart to update</Trans>
        ) : downloading ? (
          <Trans>Downloading…</Trans>
        ) : busy || state.phase === "checking" ? (
          <Trans>Checking…</Trans>
        ) : (
          <Trans>Check for updates</Trans>
        )}
      </Button>
    </section>
  );
}
