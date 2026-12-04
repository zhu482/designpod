import { Trans } from "@lingui/react/macro";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  FailureStateCard,
  PageCrashFallback,
} from "@opendesignbot/ui-web";
import type { ComponentType, ReactNode } from "react";
import { Component } from "react";
import { lazyComponent } from "../lib/platform/preload-recovery";

type ErrorBoundaryProps = {
  children: ReactNode;
  fallback: ReactNode;
};

/** Keeps a render failure (or a lazy chunk that failed to load) inside its subtree. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** L3 inline fallback for a lazily loaded section inside an otherwise working panel. */
export function SectionLoadFailed() {
  return (
    <div className="px-2.5 pb-2">
      <FailureStateCard
        variant="bar"
        reason={<Trans>Could not load</Trans>}
        primaryAction={{
          label: <Trans>Refresh</Trans>,
          onClick: () => window.location.reload(),
        }}
      />
    </div>
  );
}

/**
 * Lazy-loads an overlay. If its chunk fails to load (network blip, missing
 * chunk) or it throws while rendering, renders the unified L4 PageCrashFallback.
 */
export function lazyOverlay<Props extends { onClose: () => void }>(
  load: () => Promise<ComponentType<Props>>,
) {
  const Overlay = lazyComponent(load);
  // biome-ignore lint/correctness/noComponentHookFactories: called once per overlay at module scope, like lazy().
  return function LazyOverlay(props: Props) {
    return (
      <ErrorBoundary
        fallback={
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) props.onClose();
            }}
          >
            <DialogContent className="border-0 bg-transparent p-0 shadow-none sm:max-w-md">
              <DialogTitle className="sr-only">
                <Trans>Could not load</Trans>
              </DialogTitle>
              <PageCrashFallback
                title={<Trans>Could not load</Trans>}
                primaryLabel={<Trans>Refresh</Trans>}
                onPrimary={() => window.location.reload()}
                secondaryLabel={<Trans>Close</Trans>}
                onSecondary={props.onClose}
              />
            </DialogContent>
          </Dialog>
        }
      >
        <Overlay {...props} />
      </ErrorBoundary>
    );
  };
}
