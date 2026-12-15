import { Trans } from "@lingui/react/macro";
import { Check, RefreshCw } from "lucide-react";
import { useHostConnectionState } from "../../lib/query/host-connection";

export function HostConnectionBanner() {
  const state = useHostConnectionState();
  if (state === "online") return null;

  const isReconnecting = state === "reconnecting";

  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-50 flex justify-center px-4">
      <div
        role="status"
        aria-live="polite"
        data-testid="host-connection-banner"
        data-state={state}
        className={`pointer-events-auto inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-caption font-medium shadow-sm backdrop-blur ${
          isReconnecting
            ? "border-warning/30 bg-card/95 text-warning"
            : "border-success/30 bg-card/95 text-success"
        }`}
      >
        {isReconnecting ? (
          <>
            <RefreshCw className="size-3.5 animate-spin" aria-hidden="true" />
            <span>
              <Trans>Host disconnected — reconnecting…</Trans>
            </span>
          </>
        ) : (
          <>
            <Check className="size-3.5" aria-hidden="true" />
            <span>
              <Trans>Reconnected to host</Trans>
            </span>
          </>
        )}
      </div>
    </div>
  );
}
